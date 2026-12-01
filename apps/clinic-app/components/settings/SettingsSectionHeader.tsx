import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import { theme } from '../../constants/theme';
import type { SettingSearchEntry } from './settingsSearchIndex';

export interface SettingsSectionHeaderProps {
  groupLabel: string;
  title: string;
  description: string;
  filterQuery?: string;
  matchedEntries?: ReadonlyArray<SettingSearchEntry>;
  onJumpToEntry?: (entry: SettingSearchEntry) => void;
  onClearFilter?: () => void;
}

/**
 * Uniform lightweight section header displayed above every Settings tab.
 * Establishes a consistent visual & typographic hierarchy across all 15 sections
 * and surfaces quick-jump chips for matched settings when searching.
 */
export default function SettingsSectionHeader({
  groupLabel,
  title,
  description,
  filterQuery,
  matchedEntries = [],
  onJumpToEntry,
  onClearFilter,
}: SettingsSectionHeaderProps) {
  const trimmedQuery = (filterQuery ?? '').trim();
  const hasSearchContext = Boolean(trimmedQuery);

  return (
    <View style={styles.container} testID="settings-section-header">
      <View style={styles.topRow}>
        <View style={styles.headingBlock}>
          <ThemedText
            variant="captionBold"
            color={theme.colors.primary}
            style={styles.kicker}
            numberOfLines={1}
          >
            {groupLabel.toUpperCase()}
          </ThemedText>
          <ThemedText variant="h2" color={theme.colors.text} style={styles.title}>
            {title}
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.description}>
            {description}
          </ThemedText>
        </View>

        {hasSearchContext && onClearFilter ? (
          <View style={styles.filterBadgeRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
              Matching &ldquo;{trimmedQuery}&rdquo;
            </ThemedText>
            <Button
              title="Clear search"
              variant="ghost"
              size="xs"
              icon="close"
              onPress={onClearFilter}
              testID="settings-section-clear-filter"
            />
          </View>
        ) : null}
      </View>

      {hasSearchContext && matchedEntries.length > 0 ? (
        <View style={styles.matchStrip} testID="settings-section-match-chips">
          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.matchLabel}>
            Jump to setting:
          </ThemedText>
          <View style={styles.matchChipsRow}>
            {matchedEntries.map((entry) => (
              <Chip
                key={entry.id}
                label={entry.title}
                size="sm"
                tone="primary"
                icon="chevronRight"
                onPress={() => onJumpToEntry?.(entry)}
                testID={`section-match-jump-${entry.id}`}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    minWidth: 0,
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  headingBlock: {
    flex: 1,
    minWidth: 220,
    gap: 3,
  },
  kicker: {
    letterSpacing: 0.7,
  },
  title: {
    letterSpacing: -0.25,
  },
  description: {
    lineHeight: 20,
  },
  filterBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  matchStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
  matchLabel: {
    flexShrink: 0,
  },
  matchChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
});
