import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const APP_ROOT = resolve(import.meta.dir, '..');

function readAppFile(relPath: string): string {
  return readFileSync(resolve(APP_ROOT, relPath), 'utf8');
}

describe('My Profile Settings Entry Points (Option 1)', () => {
  test('headerOptions.tsx exports NativeHeaderSettingsButton navigating to SettingsScreen', () => {
    const content = readAppFile('navigation/navigators/headerOptions.tsx');
    expect(content).toContain('export function NativeHeaderSettingsButton');
    expect(content).toContain('icon="settings"');
    expect(content).toContain('accessibilityLabel="Settings"');
    expect(content).toContain("navigation.navigate('Main', { screen: 'SettingsScreen' })");
  });

  test('MainStack.tsx wires NativeHeaderSettingsButton into ProfileScreen headerRight', () => {
    const content = readAppFile('navigation/navigators/MainStack.tsx');
    expect(content).toContain('NativeHeaderSettingsButton');
    expect(content).toMatch(
      /ProfileScreen:\s*createNativeStackScreen\(\{[\s\S]*?headerRight:\s*\(\)\s*=>\s*<NativeHeaderSettingsButton\s*\/>/,
    );
  });

  test('WebAppFrame.web.tsx passes showAccountActions and onOpenSettings for ProfileScreen header', () => {
    const content = readAppFile('components/layout/WebAppFrame.web.tsx');
    expect(content).toContain("const isProfileHeader = focusedScreenName === 'ProfileScreen';");
    expect(content).toContain('showAccountActions={isProfileHeader}');
    expect(content).toContain("isProfileHeader ? () => navigation.navigate('SettingsScreen') : undefined");
  });

  test('Profile.screen.tsx and Profile.screen.web.tsx include bottom App & Account Settings row', () => {
    for (const file of [
      'navigation/screens/profile/Profile.screen.tsx',
      'navigation/screens/profile/Profile.screen.web.tsx',
    ]) {
      const content = readAppFile(file);
      expect(content).toContain('<SettingsSection title="App & Account">');
      expect(content).toContain('title="Settings"');
      expect(content).toContain("icon={{ android: 'settings', ios: 'gear' }}");
      expect(content).toContain("navigation.navigate('Main', { screen: 'SettingsScreen' })");
    }
  });

  test('Settings.screen.tsx and Settings.screen.web.tsx use SCREEN_MAX_WIDTH.content matching Profile', () => {
    for (const file of [
      'navigation/screens/settings/Settings.screen.tsx',
      'navigation/screens/settings/Settings.screen.web.tsx',
    ]) {
      const content = readAppFile(file);
      expect(content).toContain('SCREEN_MAX_WIDTH.content');
      expect(content).not.toContain('SCREEN_MAX_WIDTH.form');
    }
  });

  test('WebSidebar.web.tsx removes redundant ProfileScreen primary nav item and highlights bottom user menu when active', () => {
    const content = readAppFile('components/layout/WebSidebar.web.tsx');
    expect(content).toContain("item.key !== 'ProfileScreen'");
    expect(content).toContain("active === 'ProfileScreen'");
    expect(content).toContain('accessibilityState={{ selected: isProfileActive }}');
  });
});
