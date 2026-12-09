import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

const SHARING_SCREENS = [
  'ShareRecordsScreen',
  'ShareCodeScreen',
  'AccessGrantsScreen',
  'AccessLogScreen',
] as const;

const SHARING_SCREEN_FILES = [
  'navigation/screens/sharing/ShareRecords.screen.tsx',
  'navigation/screens/sharing/ShareCode.screen.tsx',
  'navigation/screens/sharing/AccessGrants.screen.tsx',
  'navigation/screens/sharing/AccessLog.screen.tsx',
] as const;

describe('Clinic EZ Health Pass & Sharing Screens Layout Parity', () => {
  test('all 4 sharing screens render single collapsible header on Native and Web', () => {
    const mainStackSrc = readAppFile('navigation/navigators/MainStack.tsx');
    const mainStackWebSrc = readAppFile('navigation/navigators/MainStack.web.tsx');
    const webFrameSrc = readAppFile('components/layout/WebAppFrame.web.tsx');

    const selfHeaderMatch = webFrameSrc.match(/SELF_HEADER_PUSHED_SCREENS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
    expect(selfHeaderMatch).not.toBeNull();
    const selfHeaderSet = selfHeaderMatch![1];

    for (const screenName of SHARING_SCREENS) {
      const routeMatch = mainStackSrc.match(
        new RegExp(`${screenName}: createNativeStackScreen\\([\\s\\S]*?\\}\\),`),
      );
      expect(routeMatch).not.toBeNull();
      expect(routeMatch![0]).toContain('headerShown: false');
      expect(mainStackWebSrc).toContain(`'${screenName}'`);
      expect(selfHeaderSet).toContain(`'${screenName}'`);
    }
  });

  test('all 4 sharing screens adopt DetailScreenScaffold, useScreenLayout, editorialType, and responsive isDesktop layouts', () => {
    for (const file of SHARING_SCREEN_FILES) {
      const src = readAppFile(file);
      expect(src).toContain('DetailScreenScaffold');
      expect(src).toContain('useScreenLayout');
      expect(src).toContain('editorialType');
      expect(src).toContain('isDesktop');
      expect(src).not.toMatch(/fontWeight:\s*['"](?:600|700|800)['"]/);
      expect(src).not.toContain('name="chevronRight"');
    }
  });

  test('ShareRecordsScreen and HealthPassCard align on Health Pass + Share QR copy', () => {
    const src = readAppFile('navigation/screens/sharing/ShareRecords.screen.tsx');
    const cardSrc = readAppFile('components/home/HealthPassCard.tsx');

    expect(cardSrc).toContain('CLINIC EZ HEALTH PASS');
    expect(cardSrc).toContain('Scan to share your records and skip clinic intake forms');
    expect(cardSrc).toContain('Share QR');
    expect(cardSrc).not.toContain('View Card');

    expect(src).toContain('LinearGradient');
    expect(src).toContain('CLINIC EZ HEALTH PASS');
    expect(src).toContain('Share Health Pass');
    expect(src).toContain('loadLocalHomeDashboardSnapshot');
    expect(src).toContain('Modal');
    expect(src).toContain('onEnlarge');
    expect(src).toContain(
      "navigation.navigate('Main', { screen: 'ShareCodeScreen', params: { scopes } })",
    );
    expect(src).toContain("navigation.navigate('Main', { screen: 'AccessGrantsScreen' })");
    expect(src).not.toContain('Ready to scan');
    expect(src).not.toContain('Copy ID');
    expect(src).not.toContain('Manage access and activity');
    expect(src).toContain("accessibilityLabel={copiedId ? 'Clinic EZ ID copied' : 'Copy Clinic EZ ID'}");
    expect(src).toContain("name={copiedId ? 'check' : 'copy'}");
    expect(src).toContain('onToggleGroup={toggleScopeGroup}');
  });

  test('ShareScopeList renders animated collapsible categories and granular sub-option switches without Defaults or Show all options', () => {
    const src = readAppFile('components/sharing/ShareScopeList.tsx');
    expect(src).toContain('SHARING_SCOPE_GROUPS');
    expect(src).toContain('Toggle all ${group.title}');
    expect(src).toContain('onToggleGroup');
    expect(src).toContain('Animated');
    expect(src).toContain('Easing');
    expect(src).not.toContain('Show all options');
    expect(src).not.toContain('label="Defaults"');
  });

  test('RotatingQr centers its Try again notice action button and reflects maxRedemptions', () => {
    const src = readAppFile('components/sharing/RotatingQr.tsx');

    expect(src).toContain('effectiveScans');
    expect(src).toContain('Single-use · renews automatically');
    expect(src).toContain('Up to ${effectiveScans} scans · renews automatically');
    expect(src).toContain('Tap to enlarge');
    expect(src).toContain('onRefresh');
    expect(src).toContain("alignSelf: 'center'");
  });

  test('useShareQr uses useNetworkOnline, guards patientId, and exposes manual refresh', () => {
    const src = readAppFile('hooks/useShareQr.ts');

    expect(src).toContain('useNetworkOnline');
    expect(src).toContain('Boolean(patientId)');
    expect(src).toContain('refresh:');
    expect(src).toContain('isRefreshing:');
    expect(src).not.toContain('@react-native-community/netinfo');
  });

  test('UI polish regressions: SegmentedControl removes web focus ring, DetailMetricStrip has no border container, and ShareRecords pills do not wrap', () => {
    const segSrc = readAppFile('components/appointments/SegmentedControl.tsx');
    expect(segSrc).toContain("outlineStyle: 'none'");
    expect(segSrc).not.toContain('outlineColor: colors.focusRing');

    const detailPartsSrc = readAppFile('components/discovery/DetailUiParts.tsx');
    const metricStripMatch = detailPartsSrc.match(/export function DetailMetricStrip[\s\S]*?^}/m);
    expect(metricStripMatch).not.toBeNull();
    expect(metricStripMatch![0]).toContain('styles.metricDivider');
    expect(metricStripMatch![0]).not.toContain('borderColor: colors.border');
    expect(metricStripMatch![0]).not.toContain('shadows.sm');

    const shareSrc = readAppFile('navigation/screens/sharing/ShareRecords.screen.tsx');
    expect(shareSrc).toContain("flexWrap: 'nowrap'");
    expect(shareSrc).toContain('pillTextTruncate');
    expect(shareSrc).toContain('ellipsizeMode="tail"');
  });
});
