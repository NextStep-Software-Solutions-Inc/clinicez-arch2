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
import { isDevelopmentEnv } from '../../../services/runtimeConfig';

const SERVER_NODE_KEYWORDS = ['edge', 'server', 'node', 'url', 'api'];
const DEV_SEEDER_KEYWORDS = ['seed', 'seeder', 'dev', 'developer', 'test'];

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
  const showDevSeeder = isDevelopmentEnv();
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return;
    const activeKeywords = showDevSeeder
      ? [...SERVER_NODE_KEYWORDS, ...DEV_SEEDER_KEYWORDS]
      : SERVER_NODE_KEYWORDS;
    if (activeKeywords.some((kw) => kw.includes(q) || q.includes(kw))) {
      setExpanded(true);
    }
  }, [filterQuery, showDevSeeder]);

  return (
    <View style={styles.wrapper} testID="workstation-node-dev-section">
      <Card style={styles.card}>
        <Pressable
          onPress={() => setExpanded((prev) => !prev)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={
            showDevSeeder ? 'Toggle Server Connection and Sample Data' : 'Toggle Server Connection'
          }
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
                  {showDevSeeder ? 'Server Connection & Sample Data' : 'Server Connection'}
                </ThemedText>
                <Badge label="Advanced" variant="neutral" size="sm" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                {showDevSeeder
                  ? 'Check server connection or load sample patients for testing.'
                  : 'Check or configure your clinic server connection.'}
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
        {showDevSeeder ? <DevDataSeederCard onNavigatePatients={onNavigatePatients} /> : null}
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
