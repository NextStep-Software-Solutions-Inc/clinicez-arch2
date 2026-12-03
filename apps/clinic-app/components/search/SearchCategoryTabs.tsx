import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import type { CategoryOption } from '@shared/safe';
import Chip from '../ui/Chip';
import { theme, subscribeActiveTheme } from '../../constants/theme';

export interface SearchCategoryTabsProps {
  categories: CategoryOption[];
  activeCategory: string;
  onSelectCategory: (categoryKey: string) => void;
  resultCounts?: Record<string, number>;
}

export default function SearchCategoryTabs({
  categories,
  activeCategory,
  onSelectCategory,
  resultCounts,
}: SearchCategoryTabsProps) {
  const [, setThemeVersion] = useState(0);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  if (!categories || categories.length === 0) {
    return null;
  }

  const safeActiveCategory = (typeof activeCategory === 'string' ? activeCategory : 'all').toLowerCase();

  const visibleCategories = categories.filter((cat) => {
    const catKey = typeof cat?.key === 'string' ? cat.key : '';
    const catKeyLower = catKey.toLowerCase();
    if (catKeyLower === 'all' || safeActiveCategory === catKeyLower) {
      return true;
    }
    if (!resultCounts) {
      return true;
    }
    const count = resultCounts[catKeyLower] ?? (catKey ? resultCounts[catKey] : undefined) ?? 0;
    return count > 0;
  });

  return (
    <View
      role="tablist"
      accessibilityRole="tablist"
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderBottomColor: theme.colors.borderLight,
        },
      ]}
    >
      <View style={styles.chipRow}>
        {visibleCategories.map((cat) => {
          const catKey = typeof cat?.key === 'string' ? cat.key : '';
          const catKeyLower = catKey.toLowerCase();
          const isActive = safeActiveCategory === catKeyLower;
          const count = resultCounts?.[catKeyLower] ?? (catKey ? resultCounts?.[catKey] : undefined);
          const countLabel =
            count !== undefined ? `, ${count} ${count === 1 ? 'result' : 'results'}` : '';

          return (
            <Chip
              key={catKey || cat?.label}
              label={cat.label}
              active={isActive}
              count={count !== undefined && count > 0 ? count : undefined}
              size="sm"
              tone="primary"
              role="tab"
              accessibilityRole="tab"
              accessibilityLabel={`${cat.label} category${countLabel}`}
              onPress={() => onSelectCategory(catKey)}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
  },
});
