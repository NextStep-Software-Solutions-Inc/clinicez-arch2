import React, { useState, useEffect } from 'react';
import { Platform, View, StyleSheet, Pressable } from 'react-native';
import {
  Badge,
  Card,
  CollapsibleSection,
  Icon,
  RotatingChevron,
  ThemedText,
} from '../../ui';
import EdgeServerSwitcherSection from '../EdgeServerSwitcherSection';
import DevDataSeederCard from '../DevDataSeederCard';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';

const DEV_NODE_KEYWORDS = [
  'edge',
  'server',
  'seed',
  'seeder',
  'dev',
  'developer',
  'node',
  'test',
  'url',
  'api',
];

export interface WorkstationNodeDevSectionProps {
  filterQuery?: string;
  onNavigatePatients?: () => void;
  defaultExpanded?: boolean;
}

export default function WorkstationNodeDevSection({
  filterQuery = '',
  onNavigatePatients,
  defaultExpanded = false,
}: WorkstationNodeDevSectionProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return;
    if (DEV_NODE_KEYWORDS.some((kw) => kw.includes(q) || q.includes(kw))) {
      setExpanded(true);
    }
  }, [filterQuery]);

  return (
    <View style={styles.wrapper} testID="workstation-node-dev-section">
      <Card style={styles.card}>
        <Pressable
          onPress={() => setExpanded((prev) => !prev)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel="Toggle Server Connection and Sample Data"
          testID="toggle-workstation-node-dev"
          style={({ pressed, hovered }: any) => [
            styles.toggleHeader,
            hovered && styles.toggleHeaderHover,
            pressed && styles.toggleHeaderPressed,
          ]}
        >
          <View style={styles.headerLeft}>
            <View style={styles.iconWrap}>
              <Icon name="radio" size={theme.sizes.iconSm} color={theme.colors.primary} />
            </View>
            <View style={styles.titleWrap}>
              <View style={styles.titleRow}>
                <ThemedText variant="h3" color={theme.colors.text}>
                  Server Connection &amp; Sample Data
                </ThemedText>
                <Badge label="Advanced" variant="neutral" size="sm" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Check server connection or load sample patients for testing.
              </ThemedText>
            </View>
          </View>

          <RotatingChevron
            rotated={expanded}
            size={theme.sizes.iconMd}
            color={theme.colors.textMuted}
          />
        </Pressable>
      </Card>

      <CollapsibleSection expanded={expanded} innerStyle={styles.expandedStack}>
        <EdgeServerSwitcherSection />
        <DevDataSeederCard onNavigatePatients={onNavigatePatients} />
      </CollapsibleSection>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  card: {
    width: '100%',
    alignSelf: 'stretch',
    padding: 0,
    gap: 0,
    overflow: 'hidden',
  },
  toggleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
    ...(webTransition(['background-color']) as any),
  },
  toggleHeaderHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  toggleHeaderPressed: {
    opacity: 0.85,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm + 2,
    flex: 1,
    minWidth: 0,
  },
  iconWrap: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  expandedStack: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
});
