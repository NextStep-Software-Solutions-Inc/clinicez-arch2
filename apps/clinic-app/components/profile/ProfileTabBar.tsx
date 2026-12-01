import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Tabs, { type TabOption } from '../ui/Tabs';
import { subscribeActiveTheme, theme } from '../../constants/theme';
import type { ProfileTabDefinition, ProfileTabKey } from './types';

export const PROFILE_TAB_SEARCH_KEYWORDS: Record<ProfileTabKey, readonly string[]> = {
  profile: ['name', 'email', 'phone', 'contact', 'specialty', 'title', 'personal info'],
  credentials: ['prc', 'ptr', 'pan', 'philhealth', 's2', 'license', 'signature', 'stamp', 'prescription'],
  preferences: [
    'dark mode',
    'light mode',
    'theme',
    'appearance',
    'color theme',
    'color',
    'accent',
    'branding',
    'palette',
    'match device',
    'text size',
    'screen spacing',
    'patient charts',
    'notification sounds',
    'audio',
    'mute',
    'volume',
  ],
  security: ['password', 'security', 'account', 'server', 'connection', 'sign out'],
};

export interface ProfileTabBarProps {
  tabs: ProfileTabDefinition[];
  activeTab: ProfileTabKey;
  onSelectTab: (tab: ProfileTabKey) => void;
  /** Optional map of tabs currently holding unsaved edits, rendered as a compact warning indicator. */
  dirtyTabs?: Partial<Record<ProfileTabKey, boolean>>;
}

export default function ProfileTabBar({
  tabs,
  activeTab,
  onSelectTab,
  dirtyTabs,
}: ProfileTabBarProps) {
  const [, setThemeTick] = useState(0);
  useEffect(() => subscribeActiveTheme(() => setThemeTick((t) => t + 1)), []);

  const tabOptions = useMemo<TabOption<ProfileTabKey>[]>(
    () =>
      tabs.map((tab) => {
        const isDirty = Boolean(dirtyTabs?.[tab.key]);
        return {
          value: tab.key,
          label: tab.label,
          icon: tab.icon,
          count: tab.badge ?? (isDirty ? '•' : undefined),
          badgeVariant: isDirty && !tab.badge ? 'warning' : 'primary',
          testID: `profile-tab-${tab.key}`,
          tooltip: isDirty ? `${tab.label} (unsaved changes)` : undefined,
        };
      }),
    [tabs, dirtyTabs],
  );

  return (
    <View testID="profile-tab-bar" style={styles.barContainer}>
      <Tabs<ProfileTabKey>
        variant="underline"
        size="md"
        value={activeTab}
        onChange={onSelectTab}
        options={tabOptions}
        autoRevealActive
        edgeFade
        constantLabelWeight
        accessibilityLabel="Profile sections"
        scrollViewTestID="profile-tabs-scroll-view"
        style={styles.canonicalTabs}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  barContainer: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
  },
  canonicalTabs: {
    width: '100%',
  },
});
