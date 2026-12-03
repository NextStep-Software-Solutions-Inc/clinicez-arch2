import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import type { SearchItem } from '@shared/safe';
import ThemedText from '../ui/ThemedText';
import Icon, { IconName } from '../ui/Icon';
import Badge from '../ui/Badge';
import { theme, subscribeActiveTheme } from '../../constants/theme';

export interface SearchResultItemRowProps {
  item: SearchItem;
  isActive: boolean;
  onSelect: () => void;
  onHover?: () => void;
  /** Suppress the trailing category badge when rows are already under a single-category heading (e.g. Quick Actions). */
  hideCategoryBadge?: boolean;
}

export function resolveCategoryIcon(category: string): IconName {
  const normalized = (category || '').toLowerCase().trim();
  switch (normalized) {
    case 'patients':
      return 'patients';
    case 'consultations':
      return 'consultations';
    case 'appointments':
      return 'appointments';
    case 'queue':
      return 'ticket';
    case 'billing':
      return 'billing';
    case 'laborders':
    case 'resultreview':
      return 'lab';
    case 'settings':
      return 'settings';
    case 'quick actions':
      return 'zap';
    default:
      return 'search';
  }
}

export default function SearchResultItemRow({
  item,
  isActive,
  onSelect,
  onHover,
  hideCategoryBadge = false,
}: SearchResultItemRowProps) {
  const [, setThemeVersion] = useState(0);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  const iconName = resolveCategoryIcon(item.category);
  const badgeText = item.badgeText || item.badge?.text;
  const badgeVariant = item.badgeVariant || item.badge?.variant || 'neutral';

  return (
    <Pressable
      id={`search-item-${item.id}`}
      nativeID={`search-item-${item.id}`}
      role="option"
      accessibilityRole="menuitem"
      aria-selected={isActive}
      onPress={onSelect}
      onHoverIn={onHover}
      style={({ pressed }: any) => [
        styles.row,
        isActive
          ? [
              styles.rowActive,
              {
                backgroundColor: theme.colors.surfaceSubtle,
              },
            ]
          : {
              backgroundColor: theme.colors.transparent,
            },
        pressed && {
          backgroundColor: theme.colors.surfaceHighlight,
        },
      ]}
    >
      <View
        style={[
          styles.iconContainer,
          isActive
            ? {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
              }
            : {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.borderLight,
              },
        ]}
      >
        <Icon
          name={iconName}
          size={theme.sizes.iconSm + 2}
          color={isActive ? theme.colors.primary : theme.colors.textSecondary}
        />
      </View>

      <View style={styles.content}>
        <View style={styles.titleRow}>
          <ThemedText
            variant="bodyBold"
            color={theme.colors.text}
            numberOfLines={1}
            style={styles.titleText}
          >
            {item.title}
          </ThemedText>
          {badgeText ? (
            <Badge label={badgeText} variant={badgeVariant} size="xs" />
          ) : null}
        </View>
        {item.subtitle ? (
          <ThemedText variant="small" color={theme.colors.textMuted} numberOfLines={1}>
            {item.subtitle}
          </ThemedText>
        ) : null}
      </View>

      <View style={styles.trailing}>
        {!hideCategoryBadge && item.category ? (
          <Badge label={item.category} variant="neutral" size="xs" />
        ) : null}
        {isActive ? (
          <Icon name="arrowRight" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm + 2,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    minHeight: 52,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          outlineStyle: 'none',
          transition: 'background-color 110ms ease',
        } as any)
      : {}),
  },
  rowActive: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  iconContainer: {
    width: 34,
    height: 34,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'nowrap',
  },
  titleText: {
    flexShrink: 1,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
});
