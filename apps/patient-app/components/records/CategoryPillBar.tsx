import React, { useMemo } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { FilterChipBar, type FilterChipItem } from '../ui/FilterChipBar';
import { CATEGORY_FILTERS, type CategoryFilterId } from '../../services/records/categories';

export interface CategoryPillBarProps {
  selectedCategory: CategoryFilterId;
  onSelectCategory: (id: CategoryFilterId) => void;
  counts?: Partial<Record<CategoryFilterId, number>>;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

export const CategoryPillBar: React.FC<CategoryPillBarProps> = ({
  selectedCategory,
  onSelectCategory,
  counts,
  style,
  contentContainerStyle,
}) => {
  const items: ReadonlyArray<FilterChipItem<CategoryFilterId>> = useMemo(
    () =>
      CATEGORY_FILTERS.map((cat) => ({
        key: cat.id,
        label: cat.label,
        count: counts?.[cat.id],
      })),
    [counts],
  );

  return (
    <FilterChipBar
      items={items}
      selectedKey={selectedCategory}
      onSelect={onSelectCategory}
      style={style}
      contentContainerStyle={contentContainerStyle}
    />
  );
};

export default CategoryPillBar;
