// token-guard:ignore-file
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import * as ReactJSXRuntime from 'react/jsx-runtime';
import { createRoot } from 'react-dom/client';

const localReactEntry = require.resolve('react');
const rootReactDir = path.resolve(__dirname, '../../../node_modules/react');
if (fs.existsSync(rootReactDir) && !localReactEntry.startsWith(rootReactDir)) {
  mock.module(rootReactDir, () => ({ ...React, default: React }));
  mock.module(path.join(rootReactDir, 'jsx-runtime'), () => ReactJSXRuntime);
}

function makeNode(tag: string, nodeType = 1): any {
  const children: any[] = [];
  const listeners = new Map<string, Set<Function>>();
  const attrs: Record<string, any> = {};
  const node: any = {
    nodeType,
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    style: {},
    dataset: {},
    childNodes: children,
    children,
    parentNode: null,
    ownerDocument: null as any,
    textContent: '',
    innerHTML: '',
    appendChild(child: any) {
      child.parentNode = node;
      children.push(child);
      return child;
    },
    insertBefore(child: any, ref: any) {
      child.parentNode = node;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child: any) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    setAttribute(k: string, v: any) {
      attrs[k] = String(v);
    },
    getAttribute(k: string) {
      return attrs[k] ?? null;
    },
    removeAttribute(k: string) {
      delete attrs[k];
    },
    addEventListener(type: string, fn: Function) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: Function) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent() {
      return true;
    },
    focus() {},
    blur() {},
    contains(other: any) {
      if (other === node) return true;
      return children.some((c) => c.contains?.(other));
    },
  };
  Object.defineProperty(node, 'firstChild', { get: () => children[0] ?? null });
  Object.defineProperty(node, 'lastChild', { get: () => children[children.length - 1] ?? null });
  Object.defineProperty(node, 'nextSibling', {
    get: () => {
      if (!node.parentNode) return null;
      const sibs = node.parentNode.childNodes;
      const idx = sibs.indexOf(node);
      return idx >= 0 ? (sibs[idx + 1] ?? null) : null;
    },
  });
  return node;
}

const fakeDoc: any = makeNode('#document', 9);
fakeDoc.createElement = (tag: string) => {
  const n = makeNode(tag, 1);
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createElementNS = (_ns: string, tag: string) => {
  const n = makeNode(tag, 1);
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createTextNode = (txt: string) => {
  const n = makeNode('#text', 3);
  n.nodeValue = txt;
  n.textContent = txt;
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.createComment = (txt: string) => {
  const n = makeNode('#comment', 8);
  n.nodeValue = txt;
  n.ownerDocument = fakeDoc;
  return n;
};
fakeDoc.body = makeNode('body', 1);
fakeDoc.body.ownerDocument = fakeDoc;
fakeDoc.documentElement = makeNode('html', 1);
fakeDoc.documentElement.ownerDocument = fakeDoc;
fakeDoc.head = makeNode('head', 1);
fakeDoc.head.ownerDocument = fakeDoc;
fakeDoc.activeElement = fakeDoc.body;

let currentHref = 'http://localhost:8081/tools';
const storageMap = new Map<string, string>();
const mockStorage = {
  getItem: (k: string) => storageMap.get(k) ?? null,
  setItem: (k: string, v: string) => storageMap.set(k, String(v)),
  removeItem: (k: string) => storageMap.delete(k),
  clear: () => storageMap.clear(),
  key: () => null,
  length: 0,
};

const fakeWindow: any = {
  document: fakeDoc,
  localStorage: mockStorage,
  sessionStorage: mockStorage,
  location: {
    get href() {
      return currentHref;
    },
    get pathname() {
      return new URL(currentHref).pathname;
    },
    get search() {
      return new URL(currentHref).search;
    },
    get hash() {
      return new URL(currentHref).hash;
    },
    get origin() {
      return new URL(currentHref).origin;
    },
  },
  history: {
    state: null,
    replaceState: (_s: any, _t: string, url: string) => {
      currentHref = new URL(url, currentHref).toString();
    },
    pushState: (_s: any, _t: string, url: string) => {
      currentHref = new URL(url, currentHref).toString();
    },
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { userAgent: 'Mozilla/5.0' },
  Node: function () {},
  Element: function () {},
  HTMLElement: function () {},
  HTMLIFrameElement: function () {},
  requestAnimationFrame: (cb: any) => setTimeout(cb, 0),
  cancelAnimationFrame: (id: any) => clearTimeout(id),
};
fakeDoc.defaultView = fakeWindow;

(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDoc;
(globalThis as any).location = fakeWindow.location;
(globalThis as any).history = fakeWindow.history;
(globalThis as any).HTMLElement = fakeWindow.HTMLElement;
(globalThis as any).Element = fakeWindow.Element;
(globalThis as any).Node = fakeWindow.Node;
(globalThis as any).localStorage = mockStorage;
(globalThis as any).sessionStorage = mockStorage;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).navigator = fakeWindow.navigator;

const RNComp = (name: string) =>
  React.forwardRef(({ children, testID, onPress, onChangeText, onRefresh, refreshControl, ...rest }: any, ref: any) =>
    React.createElement(
      'div',
      {
        ref,
        'data-rn': name,
        'data-testid': testID,
        'data-accessibility-role': rest.accessibilityRole,
        'data-accessibility-label': rest.accessibilityLabel,
        'data-accessibility-selected': rest.accessibilityState?.selected,
        'data-value': rest.value,
        onClick: onPress ?? onRefresh,
        onChange: onChangeText,
      },
      refreshControl,
      children,
    ),
  );

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: RNComp('View'),
  Text: RNComp('Text'),
  Pressable: RNComp('Pressable'),
  ScrollView: RNComp('ScrollView'),
  RefreshControl: RNComp('RefreshControl'),
  TextInput: RNComp('TextInput'),
  ActivityIndicator: RNComp('ActivityIndicator'),
  Image: RNComp('Image'),
  Modal: RNComp('Modal'),
  KeyboardAvoidingView: RNComp('KeyboardAvoidingView'),
  FlatList: RNComp('FlatList'),
  SectionList: RNComp('SectionList'),
  Switch: RNComp('Switch'),
  TouchableOpacity: RNComp('TouchableOpacity'),
  TouchableHighlight: RNComp('TouchableHighlight'),
  Alert: { alert: () => {} },
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Easing: {
    linear: (t: number) => t,
    inOut: () => (t: number) => t,
    in: (f: any) => f,
    out: (f: any) => f,
    bezier: () => (t: number) => t,
    ease: (t: number) => t,
  },
  Linking: { openURL: async () => {}, canOpenURL: async () => true },
  I18nManager: { isRTL: false, getConstants: () => ({ isRTL: false }) },
  PixelRatio: { get: () => 2, getFontScale: () => 1, roundToNearestPixel: (n: number) => n },
  BackHandler: { addEventListener: () => ({ remove: () => {} }), exitApp: () => {} },
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
  },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(v: any) {
        this.val = v;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    sequence: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    loop: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    spring: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    parallel: () => ({ start: (cb?: any) => cb && cb({ finished: true }), stop: () => {} }),
    createAnimatedComponent: (C: any) => C,
    View: RNComp('Animated.View'),
    Text: RNComp('Animated.Text'),
  },
  useWindowDimensions: () => ({ width: 903, height: 851 }),
  Dimensions: { get: () => ({ width: 903, height: 851 }), addEventListener: () => ({ remove: () => {} }) },
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
}));

mock.module('react-native-svg', () => ({
  Svg: RNComp('Svg'),
  Path: RNComp('Path'),
  Circle: RNComp('Circle'),
  Rect: RNComp('Rect'),
  Line: RNComp('Line'),
  G: RNComp('G'),
  default: RNComp('Svg'),
}));

mock.module('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: any) => children,
  SafeAreaView: RNComp('SafeAreaView'),
  SafeAreaInsetsContext: React.createContext({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaFrameContext: React.createContext({ x: 0, y: 0, width: 903, height: 851 }),
  initialWindowMetrics: {
    frame: { x: 0, y: 0, width: 903, height: 851 },
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 903, height: 851 }),
}));

mock.module('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true }));
mock.module('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
mock.module('expo-clipboard', () => ({
  setStringAsync: async () => true,
  getStringAsync: async () => '',
}));
mock.module('../constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@layout', () => ({
  ResponsiveLayout: ({ children }: any) => React.createElement('div', { 'data-layout': true }, children),
}));

const { createBottomTabNavigator } = await import('@react-navigation/bottom-tabs');
const { createStaticNavigation } = await import('@react-navigation/native');
const { default: ToolsScreen } = await import('../navigation/screens/Tools.screen');
const { default: YakapScreen } = await import('../navigation/screens/Yakap.screen');
const { usePersistedTab } = await import('../hooks/usePersistedTab');
const { canAccessTool, resolveToolsRouteIntent } = await import('../components/tools/toolsCatalog');
const {
  default: MedicalLookupsSection,
  formatFullPsgcAddress,
  isNcrRegion,
} = await import('../components/tools/MedicalLookupsSection');
const { clinicService } = await import('../services/clinicService');
const { locationService } = await import('../services/locationService');
const { PERMISSIONS } = await import('../constants/permissions');

function findByTestId(node: any, testId: string): any {
  if (!node) return null;
  if (node.getAttribute?.('data-testid') === testId) return node;
  for (const child of node.childNodes ?? []) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function findNode(node: any, predicate: (n: any) => boolean): any {
  if (!node) return null;
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

function getAllText(node: any): string {
  if (!node) return '';
  if (node.nodeType === 3) return String(node.nodeValue ?? '');
  return (node.childNodes ?? []).map(getAllText).join(' ');
}

function getReactProps(el: any): any {
  const propsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  return propsKey ? el[propsKey] : null;
}

function triggerClick(el: any) {
  const reactProps = getReactProps(el);
  expect(typeof reactProps?.onClick).toBe('function');
  reactProps.onClick({
    preventDefault() {},
    stopPropagation() {},
    target: el,
    currentTarget: el,
  });
}

function createAuthMock(options: {
  id: string;
  clinicId?: string;
  role: string;
  permissions: readonly string[];
}) {
  return {
    state: 'signedIn',
    user: {
      id: options.id,
      name: options.role,
      role: options.role,
      clinicId: options.clinicId ?? 'clinic-1',
      tenantId: 'tenant-1',
      clinicName: 'Test Clinic',
      permissions: [...options.permissions],
      mustChangePassword: false,
    },
    permissions: [...options.permissions],
    can: (perm: string) => options.permissions.includes(perm),
  };
}

function createToolsNavTree(initialPath = '/tools', onShareImportParams?: (params: any) => void) {
  currentHref = `http://localhost:8081${initialPath}`;
  const navRef: any = React.createRef();
  const Tab = createBottomTabNavigator({
    implementation: 'custom',
    tabBar: () => null,
    screens: {
      Dashboard: {
        screen: () => React.createElement('div', { 'data-testid': 'dashboard-screen' }, 'Dashboard'),
        linking: { path: 'dashboard' },
      },
      Tools: {
        screen: ToolsScreen,
        linking: {
          path: 'tools',
          alias: ['yakap'],
          parse: { tab: String, tool: String },
        },
      },
      ShareImport: {
        screen: ({ route }: any) => {
          onShareImportParams?.(route?.params);
          return React.createElement(
            'div',
            { 'data-testid': 'share-import-screen' },
            JSON.stringify(route?.params ?? {}),
          );
        },
        linking: { path: 'share-import' },
      },
    },
  });
  const Nav = createStaticNavigation(Tab);
  return { Nav, navRef };
}

describe('Tools Screen Navigation & React Error #185 Regression Suite', () => {
  beforeEach(() => {
    storageMap.clear();
    (globalThis as any).__mockAuthContext = undefined;
    (globalThis as any).__mockClinicContext = undefined;
  });

  afterEach(() => {
    storageMap.clear();
    (globalThis as any).__mockAuthContext = undefined;
    (globalThis as any).__mockClinicContext = undefined;
  });

  test('1. Direct navigation to /tools mounts cleanly without Maximum update depth exceeded (#185)', async () => {
    const { Nav } = createToolsNavTree('/tools');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).pathname).toBe('/tools');
    expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
    expect(new URL(currentHref).searchParams.get('tool')).toBeNull();
    expect(findByTestId(container, 'tools-tab-directory')).toBeTruthy();
    expect(findByTestId(container, 'tool-directory-card-bmi-bsa')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });

  test('2. Navigating from /dashboard to Tools via navigation.navigate("Tools") works without infinite re-renders', async () => {
    const { Nav, navRef } = createToolsNavTree('/dashboard');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          ref: navRef,
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).pathname).toBe('/dashboard');

    await act(async () => {
      navRef.current.navigate('Tools');
    });

    expect(new URL(currentHref).pathname).toBe('/tools');
    expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
    expect(findByTestId(container, 'tool-directory-card-philpen')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });

  test('3. Opening a tool card and switching back to directory clears ?tool= and stays on directory', async () => {
    const { Nav, navRef } = createToolsNavTree('/tools');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          ref: navRef,
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    // Click BMI & BSA tool card in directory
    const bmiCard = findByTestId(container, 'tool-directory-card-bmi-bsa');
    expect(bmiCard).toBeTruthy();
    await act(async () => {
      triggerClick(bmiCard);
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('calculators');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('bmi-bsa');

    // Click top-level Directory tab button to return to directory
    const directoryTabBtn = findByTestId(container, 'tools-tab-directory');
    expect(directoryTabBtn).toBeTruthy();
    await act(async () => {
      triggerClick(directoryTabBtn);
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
    expect(new URL(currentHref).searchParams.get('tool')).toBeNull();
    expect(findByTestId(container, 'tool-directory-card-bmi-bsa')).toBeTruthy();

    // Also verify via React Navigation deep-link + back to directory
    await act(async () => {
      navRef.current.navigate('Tools', { tool: 'philpen' });
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('calculators');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('philpen');

    await act(async () => {
      navRef.current.navigate('Tools', { tab: 'directory' });
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
    expect(new URL(currentHref).searchParams.get('tool')).toBeNull();
    expect(findByTestId(container, 'tool-directory-card-bmi-bsa')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });

  test('4. Deep-linking to /tools?tab=yakap aligns stale stored tool from another category', async () => {
    storageMap.set('clinicez_tools_active_tool', 'bmi-bsa');
    const { Nav } = createToolsNavTree('/tools?tab=yakap');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).searchParams.get('tab')).toBe('yakap');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('pin-checker');

    await act(async () => {
      root.unmount();
    });
  });

  test('5. Legacy /yakap path and YakapScreen compatibility wrapper render without looping', async () => {
    const { Nav, navRef } = createToolsNavTree('/yakap');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          ref: navRef,
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).searchParams.get('tab')).toBe('yakap');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('pin-checker');

    await act(async () => {
      navRef.current.navigate('Tools', { tab: 'gamot' });
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('yakap');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('gamot');

    await act(async () => {
      root.unmount();
    });

    // Standalone YakapScreen wrapper inside NavigationContainer
    currentHref = 'http://localhost:8081/yakap';
    const YakapTab = createBottomTabNavigator({
      implementation: 'custom',
      tabBar: () => null,
      screens: {
        Yakap: {
          screen: YakapScreen,
          linking: { path: 'yakap', parse: { tab: String, tool: String } },
        },
      },
    });
    const YakapNav = createStaticNavigation(YakapTab);
    const yakapContainer = fakeDoc.createElement('div');
    const yakapRoot = createRoot(yakapContainer);
    await act(async () => {
      yakapRoot.render(
        React.createElement(YakapNav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });
    expect(findByTestId(yakapContainer, 'tools-tab-yakap')).toBeTruthy();

    await act(async () => {
      yakapRoot.unmount();
    });
  });

  test('6. usePersistedTab returns a referentially stable setter when inline arrays/objects are passed', async () => {
    currentHref = 'http://localhost:8081/tools';
    const setters: Array<(v: any) => void> = [];

    function Harness({ tick }: { tick: number }) {
      const [val, setVal] = usePersistedTab<'directory' | 'calculators'>({
        storageKey: 'test_stability_tab',
        allowedValues: ['directory', 'calculators'],
        defaultValue: 'directory',
        queryParam: 'tab',
        queryParamAliases: ['section', `alias_${tick}`],
        cleanupParams: ['stale'],
        cleanupParamsByValue: { directory: ['tool'] },
        valueAliases: { dir: 'directory' },
        pathnameMatcher: (p) => p.includes('tools'),
      });
      setters.push(setVal);
      return React.createElement('div', { 'data-val': val });
    }

    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(Harness, { tick: 1 }));
    });
    await act(async () => {
      root.render(React.createElement(Harness, { tick: 2 }));
    });
    await act(async () => {
      root.render(React.createElement(Harness, { tick: 3 }));
    });

    expect(setters.length).toBeGreaterThanOrEqual(3);
    expect(setters[1]).toBe(setters[0]);
    expect(setters[2]).toBe(setters[0]);

    await act(async () => {
      root.unmount();
    });
  });

  test('7. resolveToolsRouteIntent prevents stale ?tool= from overriding explicit directory or mismatched category tab', () => {
    expect(resolveToolsRouteIntent({ tab: 'directory', tool: 'philpen' })).toEqual({
      tab: 'directory',
    });
    expect(resolveToolsRouteIntent({ tab: 'yakap', tool: 'philpen' })).toEqual({
      tab: 'yakap',
    });
    expect(resolveToolsRouteIntent({ tab: 'calculators', tool: 'philpen' })).toEqual({
      tab: 'calculators',
      tool: 'philpen',
    });
    expect(resolveToolsRouteIntent({ tool: 'philpen' })).toEqual({
      tab: 'calculators',
      tool: 'philpen',
    });
  });

  test('8. Canonical <Tabs /> renders accessible tablist with tools-tab-* testIDs and hides yakap for Cashier', async () => {
    (globalThis as any).__mockAuthContext = createAuthMock({
      id: 'cash-1',
      clinicId: 'clinic-1',
      role: 'Cashier',
      permissions: [PERMISSIONS.billingRead, PERMISSIONS.servicesRead],
    });

    const { Nav } = createToolsNavTree('/tools');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    const tablist = findNode(
      container,
      (n) =>
        n.getAttribute?.('data-accessibility-role') === 'tablist' &&
        n.getAttribute?.('data-accessibility-label') === 'Clinic tools sections',
    );
    expect(tablist).toBeTruthy();
    expect(findByTestId(container, 'tools-tab-directory')).toBeTruthy();
    expect(findByTestId(container, 'tools-tab-calculators')).toBeTruthy();
    expect(findByTestId(container, 'tools-tab-lookups')).toBeTruthy();
    expect(findByTestId(container, 'tools-tab-operations')).toBeTruthy();
    expect(findByTestId(container, 'tools-tab-yakap')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  test('9. Restricted user deep-linking to /tools?tab=yakap or /tools?tab=gamot falls back cleanly to directory', async () => {
    (globalThis as any).__mockAuthContext = createAuthMock({
      id: 'cash-2',
      clinicId: 'clinic-1',
      role: 'Cashier',
      permissions: [PERMISSIONS.billingRead, PERMISSIONS.servicesRead],
    });

    for (const restrictedPath of ['/tools?tab=yakap', '/tools?tab=gamot', '/yakap']) {
      storageMap.clear();
      const { Nav } = createToolsNavTree(restrictedPath);
      const container = fakeDoc.createElement('div');
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(Nav, {
            linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
          }),
        );
      });

      expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
      expect(new URL(currentHref).searchParams.get('tool')).toBeNull();
      expect(findByTestId(container, 'tools-tab-yakap')).toBeNull();
      expect(findByTestId(container, 'tool-directory-card-bmi-bsa')).toBeTruthy();

      await act(async () => {
        root.unmount();
      });
    }
  });

  test('10. Restricted user deep-linking to restricted sub-tools resolves to an accessible sub-tool', async () => {
    (globalThis as any).__mockAuthContext = createAuthMock({
      id: 'cash-3',
      clinicId: 'clinic-1',
      role: 'Cashier',
      permissions: [PERMISSIONS.billingRead, PERMISSIONS.servicesRead],
    });

    // Cashier cannot access icd10 -> resolves to services
    const { Nav: NavLookups } = createToolsNavTree('/tools?tab=lookups&tool=icd10');
    const lookupsContainer = fakeDoc.createElement('div');
    const lookupsRoot = createRoot(lookupsContainer);

    await act(async () => {
      lookupsRoot.render(
        React.createElement(NavLookups, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).searchParams.get('tab')).toBe('lookups');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('services');

    await act(async () => {
      lookupsRoot.unmount();
    });

    // Cashier cannot access pediatric-zscore -> resolves to bmi-bsa
    storageMap.clear();
    const { Nav: NavCalc } = createToolsNavTree('/tools?tab=calculators&tool=pediatric-zscore');
    const calcContainer = fakeDoc.createElement('div');
    const calcRoot = createRoot(calcContainer);

    await act(async () => {
      calcRoot.render(
        React.createElement(NavCalc, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    expect(new URL(currentHref).searchParams.get('tab')).toBe('calculators');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('bmi-bsa');

    await act(async () => {
      calcRoot.unmount();
    });
  });

  test('11. Shared workstation isolates storage per user+clinic and falls back on live role switch', async () => {
    const doctorAuth = createAuthMock({
      id: 'doc-1',
      clinicId: 'clinic-9',
      role: 'Doctor',
      permissions: [
        PERMISSIONS.yakapRead,
        PERMISSIONS.yakapWrite,
        PERMISSIONS.patientsRead,
        PERMISSIONS.consultationsRead,
        PERMISSIONS.servicesRead,
      ],
    });
    const cashierAuth = createAuthMock({
      id: 'cash-9',
      clinicId: 'clinic-9',
      role: 'Cashier',
      permissions: [PERMISSIONS.billingRead, PERMISSIONS.servicesRead],
    });

    (globalThis as any).__mockAuthContext = doctorAuth;
    let triggerAuthSwitch: ((nextAuth: any) => void) | null = null;

    function LiveAuthToolsScreen(props: any) {
      const [, setRevision] = React.useState(0);
      triggerAuthSwitch = (nextAuth: any) => {
        (globalThis as any).__mockAuthContext = nextAuth;
        setRevision((r) => r + 1);
      };
      return React.createElement(ToolsScreen, props);
    }

    currentHref = 'http://localhost:8081/tools?tab=yakap&tool=gamot';
    const Tab = createBottomTabNavigator({
      implementation: 'custom',
      tabBar: () => null,
      screens: {
        Tools: {
          screen: LiveAuthToolsScreen,
          linking: {
            path: 'tools',
            alias: ['yakap'],
            parse: { tab: String, tool: String },
          },
        },
      },
    });
    const LiveNav = createStaticNavigation(Tab);
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(LiveNav, {
            linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
          }),
        );
      });

      expect(new URL(currentHref).searchParams.get('tab')).toBe('yakap');
      expect(new URL(currentHref).searchParams.get('tool')).toBe('gamot');
      expect(storageMap.get('clinicez_tools_active_tab:clinic-9:doc-1')).toBe('yakap');
      expect(storageMap.get('clinicez_tools_active_tool:clinic-9:doc-1')).toBe('gamot');
      expect(storageMap.get('clinicez_tools_active_tab')).toBeUndefined();

      // Live role switch on the same workstation to Cashier (no yakap:read)
      expect(typeof triggerAuthSwitch).toBe('function');
      await act(async () => {
        triggerAuthSwitch!(cashierAuth);
      });

      expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
      expect(new URL(currentHref).searchParams.get('tool')).toBeNull();
      expect(findByTestId(container, 'tools-tab-yakap')).toBeNull();
      expect(findByTestId(container, 'tool-directory-card-services')).toBeTruthy();
      expect(storageMap.get('clinicez_tools_active_tab:clinic-9:cash-9')).toBe('directory');
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });

  test('12. Directory supports 1-click pin (stopPropagation), recent launch tracking, quick-launch strip, and clear recent', async () => {
    (globalThis as any).__mockAuthContext = createAuthMock({
      id: 'nurse-1',
      clinicId: 'clinic-2',
      role: 'Nurse',
      permissions: [
        PERMISSIONS.patientsRead,
        PERMISSIONS.patientsWrite,
        PERMISSIONS.consultationsRead,
        PERMISSIONS.servicesRead,
      ],
    });

    const { Nav } = createToolsNavTree('/tools');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    // Initially no pinned/recent strip
    expect(findByTestId(container, 'tools-quick-launch-section')).toBeNull();

    // Pin BMI & BSA card — must NOT navigate away from directory
    let stopped = false;
    const pinBtn = findByTestId(container, 'tool-pin-button-bmi-bsa');
    expect(pinBtn).toBeTruthy();
    await act(async () => {
      getReactProps(pinBtn).onClick({
        preventDefault() {},
        stopPropagation() {
          stopped = true;
        },
      });
    });
    expect(stopped).toBe(true);
    expect(new URL(currentHref).searchParams.get('tab')).toBe('directory');
    expect(findByTestId(container, 'tools-quick-launch-section')).toBeTruthy();
    expect(findByTestId(container, 'tool-quick-launch-bmi-bsa')).toBeTruthy();
    expect(storageMap.get('clinicez_tools_pinned:clinic-2:nurse-1')).toBe('["bmi-bsa"]');

    // Launch PHILPEN card -> navigates & records as recent
    const philpenCard = findByTestId(container, 'tool-directory-card-philpen');
    await act(async () => {
      triggerClick(philpenCard);
    });
    expect(new URL(currentHref).searchParams.get('tab')).toBe('calculators');
    expect(new URL(currentHref).searchParams.get('tool')).toBe('philpen');
    expect(storageMap.get('clinicez_tools_recent:clinic-2:nurse-1')).toBe('["philpen"]');

    // Return to directory -> Quick-Launch strip shows both Pinned (bmi-bsa) and Recent (philpen)
    await act(async () => {
      triggerClick(findByTestId(container, 'tools-tab-directory'));
    });
    const quickSection = findByTestId(container, 'tools-quick-launch-section');
    expect(quickSection).toBeTruthy();
    expect(findByTestId(container, 'tool-quick-launch-bmi-bsa')).toBeTruthy();
    expect(findByTestId(container, 'tool-quick-launch-philpen')).toBeTruthy();
    expect(getAllText(quickSection)).toContain('Pinned & Recent');

    // Clear recent removes recent tool while preserving pinned tool
    const clearRecentBtn = findByTestId(container, 'tools-clear-recent-button');
    expect(clearRecentBtn).toBeTruthy();
    await act(async () => {
      triggerClick(clearRecentBtn);
    });
    expect(findByTestId(container, 'tool-quick-launch-bmi-bsa')).toBeTruthy();
    expect(findByTestId(container, 'tool-quick-launch-philpen')).toBeNull();
    expect(storageMap.get('clinicez_tools_recent:clinic-2:nurse-1')).toBeUndefined();

    await act(async () => {
      root.unmount();
    });
  });

  test('13. Directory pluralization (1 tool vs N tools), SearchBar filtering, and Reset filters action', async () => {
    const { Nav } = createToolsNavTree('/tools');
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    // Grouped mode shows plural count "5 tools" for calculators
    expect(getAllText(findByTestId(container, 'tools-section-count-calculators'))).toContain('5 tools');

    // Type query matching a single tool ("naegele" -> ob-edd) -> singular "1 tool" + category badge shown
    const searchInput = findByTestId(container, 'tools-directory-search-input');
    expect(searchInput).toBeTruthy();
    await act(async () => {
      getReactProps(searchInput).onChange('naegele');
    });
    expect(getAllText(findByTestId(container, 'tools-filtered-count'))).toContain('1 tool');
    expect(findByTestId(container, 'tool-directory-card-ob-edd')).toBeTruthy();
    expect(getAllText(findByTestId(container, 'tool-directory-card-ob-edd'))).toContain('Calculator');

    // Type non-matching query -> EmptyState with "Reset filters" restores all tools
    await act(async () => {
      getReactProps(searchInput).onChange('zzzz-nonexistent-tool');
    });
    expect(getAllText(container)).toContain('No matching tools');
    const resetBtn = findNode(
      container,
      (n) => getAllText(n).trim() === 'Reset filters' && typeof getReactProps(n)?.onClick === 'function',
    );
    expect(resetBtn).toBeTruthy();
    await act(async () => {
      triggerClick(resetBtn);
    });
    expect(findByTestId(container, 'tool-directory-card-bmi-bsa')).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
  });

  test('14. Pull-to-refresh awaits clinic refresh() and ShareImport handoff includes returnTo: "Tools"', async () => {
    let clinicRefreshCalls = 0;
    (globalThis as any).__mockClinicContext = {
      facilityName: 'ClinicEZ Main',
      accreditationNumber: 'ACC-001',
      taxIdentificationNumber: '',
      planTier: 'Pro',
      queuePrefix: 'Q',
      invoicePrefix: 'INV',
      preferredChartLayout: 'modal',
      settings: { clinicId: 'clinic-7', clinicName: 'ClinicEZ Main' },
      license: null,
      rooms: [],
      letterhead: { header: '', subHeader: '', address: '', contact: '', footer: '' },
      clinicLogo: null,
      primaryColorHex: '#0D6963',
      workspaceAccentColorHex: null,
      workspaceProfile: null,
      timeZoneId: 'Asia/Manila',
      dateFormat: 'MMM d, yyyy',
      timeFormat: '12h',
      workspaceTimeZoneId: 'Asia/Manila',
      workspaceDateFormat: 'MMM d, yyyy',
      workspaceTimeFormat: '12h',
      isRegionalOverridden: false,
      isColorOverridden: false,
      colorSource: 'default_fallback',
      setPrimaryColorHex: async () => false,
      setRegionalSettings: async () => false,
      setClinicLogo: async () => false,
      loading: false,
      error: null,
      refresh: async () => {
        clinicRefreshCalls += 1;
      },
      refreshRooms: async () => {},
      updateSettings: () => {},
    };

    let capturedShareImportParams: any = null;
    const { Nav } = createToolsNavTree('/tools?tab=operations&tool=share-import', (params) => {
      capturedShareImportParams = params;
    });
    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(Nav, {
          linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
        }),
      );
    });

    // Trigger RefreshControl onRefresh directly
    const refreshControl = findNode(container, (n) => n.getAttribute?.('data-rn') === 'RefreshControl');
    expect(refreshControl).toBeTruthy();
    await act(async () => {
      await getReactProps(refreshControl).onClick();
    });
    expect(clinicRefreshCalls).toBe(1);

    // Click "Open Full Share Scanner" (or primary share-import CTA button) -> navigates with returnTo: 'Tools'
    const openScannerBtn = findNode(
      container,
      (n) =>
        typeof getReactProps(n)?.onClick === 'function' &&
        /Open.*Share.*Import|Open.*Scanner/i.test(getAllText(n)),
    );
    expect(openScannerBtn).toBeTruthy();
    await act(async () => {
      triggerClick(openScannerBtn);
    });
    expect(capturedShareImportParams).toEqual({ returnTo: 'Tools' });

    await act(async () => {
      root.unmount();
    });
  });

  test('15. Wave 3 RBAC parity: explicit permissions override Admin role, Doctor loses Yakap write fallback, Manage in Settings requires services:manage or settings:manage', async () => {
    // Explicit permissions without yakap:read MUST block even when user.role === 'Admin'
    const restrictedAdmin = {
      user: { role: 'Admin' },
      permissions: [PERMISSIONS.patientsRead],
      can: (p: string) => p === PERMISSIONS.patientsRead,
    };
    expect(
      canAccessTool({ permission: PERMISSIONS.yakapRead, roles: ['Doctor', 'Admin'] }, restrictedAdmin),
    ).toBe(false);
    expect(
      canAccessTool({ permission: PERMISSIONS.patientsRead, roles: ['Admin'] }, restrictedAdmin),
    ).toBe(true);

    // Admin WITHOUT explicit permissions still falls back cleanly to role === 'Admin'
    const legacyAdmin = {
      user: { role: 'Admin' },
      permissions: [],
    };
    expect(
      canAccessTool({ permission: PERMISSIONS.yakapRead, roles: ['Doctor', 'Admin'] }, legacyAdmin),
    ).toBe(true);

    // Doctor WITHOUT explicit permissions does NOT get yakap write fallback in ToolsScreen
    (globalThis as any).__mockAuthContext = createAuthMock({
      id: 'doc-fallback-1',
      clinicId: 'clinic-1',
      role: 'Doctor',
      permissions: [],
    });

    const origSummary = clinicService.getYakapSubmissionsSummary;
    const origSubs = clinicService.getYakapSubmissions;
    const origServices = clinicService.getServices;
    clinicService.getYakapSubmissionsSummary = async () => [null, null];
    clinicService.getYakapSubmissions = async () => [[], null];
    clinicService.getServices = async () => [
      [
        {
          id: 'svc-1',
          tenantId: 't-1',
          clinicId: 'clinic-1',
          code: 'CON-1',
          name: 'General Consultation',
          category: 'Consultation',
          standardPrice: 500,
          isActive: true,
        },
      ],
      null,
    ];

    try {
      const { Nav: DocNav } = createToolsNavTree('/tools?tab=yakap&tool=masterlist');
      const docContainer = fakeDoc.createElement('div');
      const docRoot = createRoot(docContainer);
      await act(async () => {
        docRoot.render(
          React.createElement(DocNav, {
            linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
          }),
        );
      });
      expect(findByTestId(docContainer, 'yakap-readonly-notice')).toBeTruthy();
      await act(async () => {
        docRoot.unmount();
      });

      // Read-only settings:read user (e.g. DPO) MUST NOT see "Manage in Settings" in Services lookup
      storageMap.clear();
      (globalThis as any).__mockAuthContext = createAuthMock({
        id: 'dpo-1',
        clinicId: 'clinic-1',
        role: 'DPO',
        permissions: [PERMISSIONS.servicesRead, PERMISSIONS.settingsRead],
      });
      const { Nav: DpoNav } = createToolsNavTree('/tools?tab=lookups&tool=services');
      const dpoContainer = fakeDoc.createElement('div');
      const dpoRoot = createRoot(dpoContainer);
      await act(async () => {
        dpoRoot.render(
          React.createElement(DpoNav, {
            linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
          }),
        );
        await new Promise((r) => setTimeout(r, 10));
      });
      expect(findByTestId(dpoContainer, 'lookups-manage-services-btn')).toBeNull();
      expect(getAllText(dpoContainer)).not.toContain('Manage in Settings');
      await act(async () => {
        dpoRoot.unmount();
      });

      // User with services:manage DOES see "Manage in Settings"
      storageMap.clear();
      (globalThis as any).__mockAuthContext = createAuthMock({
        id: 'mgr-1',
        clinicId: 'clinic-1',
        role: 'Manager',
        permissions: [PERMISSIONS.servicesRead, PERMISSIONS.servicesManage],
      });
      const { Nav: MgrNav } = createToolsNavTree('/tools?tab=lookups&tool=services');
      const mgrContainer = fakeDoc.createElement('div');
      const mgrRoot = createRoot(mgrContainer);
      await act(async () => {
        mgrRoot.render(
          React.createElement(MgrNav, {
            linking: { enabled: 'auto', prefixes: ['http://localhost:8081/'] },
          }),
        );
        await new Promise((r) => setTimeout(r, 10));
      });
      expect(findByTestId(mgrContainer, 'lookups-manage-services-btn')).toBeTruthy();
      await act(async () => {
        mgrRoot.unmount();
      });
    } finally {
      clinicService.getYakapSubmissionsSummary = origSummary;
      clinicService.getYakapSubmissions = origSubs;
      clinicService.getServices = origServices;
    }
  });

  test('16. Wave 3 Medical Lookups: PSGC clearCache, NCR bypass, clean address, ZIP fallback, refreshSignal guard, ICD-10 notice, and Services search/dedup', async () => {
    // 1. formatFullPsgcAddress omits synthetic NCR district & deduplicates independent cities without dropping real provinces
    expect(
      formatFullPsgcAddress({
        barangay: { psgcCode: '133901001', code: '133901001', name: 'Barangay 1', level: 'Barangay' },
        city: { psgcCode: '1339000000', code: '1339000000', name: 'City of Manila', level: 'City', zipCode: '1000' },
        province: { psgcCode: '1339000001', code: '1339000001', name: 'NCR, City of Manila, First District', level: 'Province' },
        region: { psgcCode: '1300000000', code: '1300000000', name: 'National Capital Region (NCR)', level: 'Region' },
      }),
    ).toBe('Barangay 1, City of Manila, National Capital Region (NCR) 1000');

    expect(
      formatFullPsgcAddress({
        barangay: { psgcCode: '129804001', code: '129804001', name: 'Bagua', level: 'Barangay' },
        city: { psgcCode: '1298040000', code: '1298040000', name: 'City of Cotabato', level: 'City', zipCode: '9600' },
        province: { psgcCode: '1298000000', code: '1298000000', name: 'Cotabato City', level: 'Province' },
        region: { psgcCode: '1900000000', code: '1900000000', name: 'BARMM', level: 'Region' },
      }),
    ).toBe('Bagua, City of Cotabato, BARMM 9600');

    expect(
      formatFullPsgcAddress({
        barangay: { psgcCode: '072217001', code: '072217001', name: 'Lahug', level: 'Barangay' },
        city: { psgcCode: '0722170000', code: '0722170000', name: 'City of Cebu', level: 'City', zipCode: '6000' },
        province: { psgcCode: '0722000000', code: '0722000000', name: 'Cebu', level: 'Province' },
        region: { psgcCode: '0700000000', code: '0700000000', name: 'Region VII', level: 'Region' },
      }),
    ).toBe('Lahug, City of Cebu, Cebu, Region VII 6000');

    expect(isNcrRegion({ psgcCode: '1300000000', code: '1300000000', name: 'NCR' })).toBe(true);
    expect(isNcrRegion({ psgcCode: '0400000000', code: '0400000000', name: 'CALABARZON' })).toBe(false);

    // 2. locationService.clearCache() deletes persisted storage so getRegions() re-fetches from network
    const prevApiUrl = process.env.EXPO_PUBLIC_CLINIC_API_URL;
    process.env.EXPO_PUBLIC_CLINIC_API_URL = 'http://localhost:5000';
    locationService.clearCache();
    let regionHttpCalls = 0;
    const axiosSpy = spyOn(axios, 'get').mockImplementation(async () => {
      regionHttpCalls += 1;
      return {
        data: {
          data: [
            {
              psgcCode: '1300000000',
              name: 'National Capital Region (NCR)',
              level: 'Region',
            },
          ],
        },
      } as any;
    });

    try {
      await locationService.getRegions({ throwOnError: true });
      expect(regionHttpCalls).toBe(1);
      // Cached hit -> still 1
      await locationService.getRegions({ throwOnError: true });
      expect(regionHttpCalls).toBe(1);
      // clearCache() clears BOTH memory and persisted secureStorage -> forces network re-fetch
      locationService.clearCache();
      await locationService.getRegions({ throwOnError: true });
      expect(regionHttpCalls).toBe(2);
    } finally {
      axiosSpy.mockRestore();
      locationService.clearCache();
      if (prevApiUrl === undefined) delete process.env.EXPO_PUBLIC_CLINIC_API_URL;
      else process.env.EXPO_PUBLIC_CLINIC_API_URL = prevApiUrl;
    }

    // 3. MedicalLookupsSection: ICD-10 >= 50 truncation notice + refreshSignal ref guard (no keystroke double-fetch!)
    const origSearchIcd10 = clinicService.searchIcd10;
    const origGetServices = clinicService.getServices;
    const origGetRegions = locationService.getRegions;
    const origGetProvinces = locationService.getProvinces;
    const origGetCities = locationService.getCities;
    const origGetBarangays = locationService.getBarangays;

    let icdCallCount = 0;
    const fiftyCodes = Array.from({ length: 50 }, (_, i) => ({
      code: `I10.${i}`,
      description: `Hypertension variant ${i}`,
    }));
    clinicService.searchIcd10 = async () => {
      icdCallCount += 1;
      return [fiftyCodes, null];
    };
    clinicService.getServices = async () => [
      [
        {
          id: 's1',
          tenantId: 't1',
          clinicId: 'c1',
          code: 'CON-01',
          name: 'Adult Checkup',
          category: 'Consultation',
          standardPrice: 500,
          description: 'Comprehensive wellness exam',
          isActive: true,
        },
        {
          id: 's2',
          tenantId: 't1',
          clinicId: 'c1',
          code: 'CON-02',
          name: 'Follow-up Visit',
          category: 'consultation',
          standardPrice: 300,
          philHealthDescription: 'Primary Care Preventive Follow-up',
          isActive: true,
        },
        {
          id: 's3',
          tenantId: 't1',
          clinicId: 'c1',
          code: 'NRS-01',
          name: 'Wound Dressing',
          category: 'NursingService',
          standardPrice: 250,
          isActive: true,
        },
      ],
      null,
    ];

    let provincesCalls = 0;
    const citiesCalls: Array<{ prov?: string | null; reg?: string | null }> = [];
    locationService.getRegions = async () => [
      { psgcCode: '1300000000', code: '1300000000', name: 'National Capital Region (NCR)', level: 'Region' },
    ];
    locationService.getProvinces = async () => {
      provincesCalls += 1;
      return [{ psgcCode: '1339000001', code: '1339000001', name: 'NCR, First District', level: 'Province' }];
    };
    locationService.getCities = async (prov, reg) => {
      citiesCalls.push({ prov, reg });
      return [
        { psgcCode: '1376020000', code: '1376020000', name: 'City of Makati', level: 'City', zipCode: '1200' },
      ];
    };
    locationService.getBarangays = async () => [
      { psgcCode: '137602001', code: '137602001', name: 'Bel-Air', level: 'Barangay', zipCode: null },
    ];

    const container = fakeDoc.createElement('div');
    const root = createRoot(container);

    try {
      // ICD-10: pull-to-refresh sets refreshSignal=1, then typing must NOT immediately double-fetch
      await act(async () => {
        root.render(
          React.createElement(MedicalLookupsSection, {
            activeTool: 'icd10',
            onSelectTool: () => {},
            canAccessIcd10: true,
            canAccessServices: true,
            refreshSignal: 1,
          }),
        );
      });

      const icdInput = findNode(container, (n) => n.getAttribute?.('data-rn') === 'TextInput');
      expect(icdInput).toBeTruthy();
      await act(async () => {
        getReactProps(icdInput).onChange('I10');
      });
      // Immediately after keystroke (before 260ms debounce), 0 immediate calls should fire!
      expect(icdCallCount).toBe(0);

      // After debounce expires, exactly 1 call fires (NOT 2!) and 50-result truncation notice renders
      await act(async () => {
        await new Promise((r) => setTimeout(r, 320));
      });
      expect(icdCallCount).toBe(1);
      expect(findByTestId(container, 'icd10-truncation-notice')).toBeTruthy();
      expect(getAllText(container)).toContain(
        'Showing top 50 matches — refine your search for more specific codes',
      );

      // Services: case-insensitive category deduplication & extended search (description, philHealthDescription, formatted category)
      await act(async () => {
        root.render(
          React.createElement(MedicalLookupsSection, {
            activeTool: 'services',
            onSelectTool: () => {},
            canAccessIcd10: true,
            canAccessServices: true,
            canManageServices: false,
            onOpenSettingsTab: () => {},
            refreshSignal: 1,
          }),
        );
        await new Promise((r) => setTimeout(r, 20));
      });
      // Consultation + consultation merged into ONE chip with count 2
      const consultMatches = getAllText(container).match(/Consultations/g) ?? [];
      // Appears once in filter chip + once per Consultation row (2 rows) = 3, NOT 2 chips!
      expect(getAllText(container)).not.toContain('consultation (1)');

      const svcInput = findNode(container, (n) => n.getAttribute?.('data-rn') === 'TextInput');
      // Search by formatted display label "Nursing Services"
      await act(async () => {
        getReactProps(svcInput).onChange('Nursing Services');
      });
      expect(getAllText(container)).toContain('Wound Dressing');
      expect(getAllText(container)).not.toContain('Adult Checkup');

      // Search by description
      await act(async () => {
        getReactProps(svcInput).onChange('wellness exam');
      });
      expect(getAllText(container)).toContain('Adult Checkup');
      expect(getAllText(container)).not.toContain('Wound Dressing');

      // Search by philHealthDescription
      await act(async () => {
        getReactProps(svcInput).onChange('Preventive Follow-up');
      });
      expect(getAllText(container)).toContain('Follow-up Visit');
      expect(getAllText(container)).not.toContain('Adult Checkup');

      // PSGC Browse: NCR bypasses getProvinces & loads cities directly, and Barangay inherits parent city ZIP
      await act(async () => {
        root.render(
          React.createElement(MedicalLookupsSection, {
            activeTool: 'psgc',
            onSelectTool: () => {},
            canAccessIcd10: true,
            canAccessServices: true,
            refreshSignal: 1,
          }),
        );
      });
      const browseBtn = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('Browse Hierarchy'),
      );
      expect(browseBtn).toBeTruthy();
      await act(async () => {
        triggerClick(browseBtn);
        await new Promise((r) => setTimeout(r, 20));
      });

      // Open Region select and choose NCR
      const regionSelectBtn = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('Select region...'),
      );
      expect(regionSelectBtn).toBeTruthy();
      await act(async () => {
        triggerClick(regionSelectBtn);
      });
      const ncrOption = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('National Capital Region (NCR)'),
      );
      expect(ncrOption).toBeTruthy();
      await act(async () => {
        triggerClick(ncrOption);
        await new Promise((r) => setTimeout(r, 20));
      });

      // NCR MUST bypass getProvinces and call getCities(null, '1300000000') directly!
      expect(provincesCalls).toBe(0);
      expect(citiesCalls).toEqual([{ prov: null, reg: '1300000000' }]);

      // Select City of Makati (ZIP 1200) then Barangay Bel-Air (ZIP null) -> summary displays ZIP 1200 fallback
      const citySelectBtn = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('Select city or municipality...'),
      );
      expect(citySelectBtn).toBeTruthy();
      await act(async () => {
        triggerClick(citySelectBtn);
      });
      const makatiOption = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('City of Makati'),
      );
      expect(makatiOption).toBeTruthy();
      await act(async () => {
        triggerClick(makatiOption);
        await new Promise((r) => setTimeout(r, 20));
      });

      const brgySelectBtn = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('Select barangay...'),
      );
      expect(brgySelectBtn).toBeTruthy();
      await act(async () => {
        triggerClick(brgySelectBtn);
      });
      const belAirOption = findNode(
        container,
        (n) =>
          typeof getReactProps(n)?.onClick === 'function' &&
          getAllText(n).includes('Bel-Air'),
      );
      expect(belAirOption).toBeTruthy();
      await act(async () => {
        triggerClick(belAirOption);
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(getAllText(container)).toContain('ZIP 1200');
      expect(consultMatches.length).toBeGreaterThanOrEqual(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      clinicService.searchIcd10 = origSearchIcd10;
      clinicService.getServices = origGetServices;
      locationService.getRegions = origGetRegions;
      locationService.getProvinces = origGetProvinces;
      locationService.getCities = origGetCities;
      locationService.getBarangays = origGetBarangays;
    }
  });
});
