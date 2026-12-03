import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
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

let currentHref = 'http://localhost:8081/result-review';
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

let mockWindowWidth = 1200;

const RNComp = (name: string) =>
  React.forwardRef(
    ({ children, testID, onPress, onChangeText, onRefresh, refreshControl, visible, source, ...rest }: any, ref: any) => {
      if (name === 'Modal' && visible === false) return null;
      return React.createElement(
        'div',
        {
          ref,
          'data-rn': name,
          'data-testid': testID,
          'data-accessibility-role': rest.accessibilityRole,
          'data-accessibility-label': rest.accessibilityLabel,
          'data-accessibility-selected': rest.accessibilityState?.selected,
          'data-value': rest.value,
          'data-src': source?.uri,
          'data-disabled': rest.disabled ? 'true' : undefined,
          onClick: onPress ?? onRefresh,
          onChange: onChangeText,
        },
        refreshControl,
        children,
      );
    },
  );

const mockNavigate = mock(() => {});
const mockSetParams = mock(() => {});
let mockHookRouteParams: any = undefined;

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
  useWindowDimensions: () => ({ width: mockWindowWidth, height: 851 }),
  Dimensions: { get: () => ({ width: mockWindowWidth, height: 851 }), addEventListener: () => ({ remove: () => {} }) },
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
}));

mock.module('react-native-svg', () => {
  const SvgComp = RNComp('Svg');
  return {
    Svg: SvgComp,
    Path: RNComp('Path'),
    Circle: RNComp('Circle'),
    Rect: RNComp('Rect'),
    Line: RNComp('Line'),
    Polyline: RNComp('Polyline'),
    Polygon: RNComp('Polygon'),
    Ellipse: RNComp('Ellipse'),
    G: RNComp('G'),
    default: SvgComp,
  };
});

mock.module('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: any) => children,
  SafeAreaView: RNComp('SafeAreaView'),
  SafeAreaInsetsContext: React.createContext({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaFrameContext: React.createContext({ x: 0, y: 0, width: 1200, height: 851 }),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1200, height: 851 }),
}));

mock.module('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, setParams: mockSetParams }),
  useRoute: () => ({ params: mockHookRouteParams }),
}));

mock.module('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true }));
mock.module('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
mock.module('expo-clipboard', () => ({ setStringAsync: async () => true, getStringAsync: async () => '' }));
mock.module('../constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@layout', () => ({
  ResponsiveLayout: ({ children, headerTitle }: any) =>
    React.createElement('div', { 'data-layout': true, 'data-header-title': headerTitle }, children),
}));

const mockOpenDocument = mock(async (..._args: any[]) => true);
mock.module('../services/documentOpener', () => ({
  openDocument: (...args: any[]) => mockOpenDocument(...args),
  openDocumentBlob: () => true,
  downloadDocument: async () => true,
}));

const { default: ResultReviewScreen } = await import('../navigation/screens/ResultReview.screen');
const { clinicService } = await import('../services/clinicService');
const { PERMISSIONS } = await import('../constants/permissions');
const { notify } = await import('../utils/feedback');
const { syncActiveTheme } = await import('../constants/theme');

import type { ClinicLabOrderRecord, LabResultReviewItem, LabResultReviewSummary } from '../services/clinicService';

function findByTestId(node: any, testId: string): any {
  if (!node) return null;
  if (node.getAttribute?.('data-testid') === testId) return node;
  for (const child of node.childNodes ?? []) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function findAll(node: any, predicate: (n: any) => boolean, out: any[] = []): any[] {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function getAllText(node: any): string {
  if (!node) return '';
  if (node.nodeType === 3) return String(node.nodeValue ?? '');
  return (node.childNodes ?? []).map(getAllText).join(' ');
}

function getReactProps(el: any): any {
  if (!el) return null;
  const propsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  return propsKey ? el[propsKey] : null;
}

function triggerClick(el: any) {
  expect(el).toBeTruthy();
  const reactProps = getReactProps(el);
  expect(typeof reactProps?.onClick).toBe('function');
  reactProps.onClick({
    preventDefault() {},
    stopPropagation() {},
    target: el,
    currentTarget: el,
  });
}

function triggerChangeText(el: any, value: string) {
  expect(el).toBeTruthy();
  const reactProps = getReactProps(el);
  expect(typeof reactProps?.onChange).toBe('function');
  reactProps.onChange(value);
}

function setAuthUser(options: {
  id: string;
  name?: string;
  role: string;
  permissions: readonly string[];
}) {
  (globalThis as any).__mockAuthContext = {
    state: 'signedIn',
    user: {
      id: options.id,
      name: options.name ?? options.role,
      email: `${options.id}@clinic.local`,
      role: options.role,
      clinicId: 'clinic-1',
      tenantId: 'tenant-1',
      clinicName: 'Test Clinic',
      permissions: [...options.permissions],
      mustChangePassword: false,
    },
    permissions: [...options.permissions],
    can: (perm: string) => options.permissions.includes(perm),
  };
}

function flushMicrotasks(ms = 25) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeReviewItem(overrides: Partial<LabResultReviewItem> = {}): LabResultReviewItem {
  return {
    id: 'res-1',
    labOrderId: 'order-1',
    orderNumber: 'LAB-2026-0001',
    patientId: 'pat-1',
    patientName: 'Juan Dela Cruz',
    orderedByDoctorName: 'Dr. Jose Reyes',
    testNames: ['Serum Potassium', 'Complete Blood Count'],
    source: 'ExternalLab',
    verificationState: 'Unverified',
    externalLabName: 'Hi-Precision Diagnostics',
    fileName: 'k-panel-report.png',
    contentType: 'image/png',
    fileSizeBytes: 24576,
    hasFile: true,
    submittedAtUtc: '2026-12-01T09:00:00Z',
    hasPanicAlert: false,
    notes: 'Fasting sample drawn at 07:30; mild lipemia noted.',
    clinicalDiagnosis: 'Chronic kidney disease stage 3',
    pathologistImpression: 'Elevated serum potassium warrants prompt clinical correlation.',
    verifiedByPathologist: 'Dr. Elena Cruz',
    pathologistPrcLicense: '0099123',
    observations: [
      {
        id: 'obs-1',
        labOrderId: 'order-1',
        loincCode: '2823-3',
        analyteCode: 'K',
        analyteName: 'Potassium',
        valueText: '6.8',
        numericValue: 6.8,
        unit: 'mmol/L',
        referenceRangeLow: 3.5,
        referenceRangeHigh: 5.1,
        abnormalFlag: 'HH',
        isCriticalPanic: true,
        remarks: 'Repeat confirmed without hemolysis',
      },
      {
        id: 'obs-2',
        labOrderId: 'order-1',
        analyteCode: 'HGB',
        analyteName: 'Hemoglobin',
        valueText: '11.2',
        numericValue: 11.2,
        unit: 'g/dL',
        referenceRangeText: '12.0 - 16.0 g/dL',
        abnormalFlag: 'L',
        isCriticalPanic: false,
      },
    ],
    ...overrides,
  };
}

function makePanicOrder(overrides: Partial<ClinicLabOrderRecord> = {}): ClinicLabOrderRecord {
  return {
    id: 'order-panic-1',
    tenantId: 'tenant-1',
    clinicId: 'clinic-1',
    orderNumber: 'LAB-2026-0099',
    patientId: 'pat-panic-1',
    patientName: 'Maria Santos',
    orderedByDoctorName: 'Dr. Jose Reyes',
    orderDate: '2026-12-01T08:00:00Z',
    status: 'Completed',
    items: [{ id: 'li-1', testName: 'Serum Potassium', category: 'Chemistry', status: 'Completed' }],
    hasCriticalPanicAlert: true,
    isPanicAcknowledged: false,
    panicAlertTriggeredAt: '2026-12-01T09:10:00Z',
    criticalFindings: 'Potassium: 6.8 mmol/L (Critical High)',
    observationsJson: JSON.stringify([
      {
        analyteCode: 'K',
        analyteName: 'Potassium',
        valueText: '6.8',
        unit: 'mmol/L',
        referenceRangeLow: 3.5,
        referenceRangeHigh: 5.1,
        abnormalFlag: 'HH',
        isCriticalPanic: true,
      },
    ]),
    ...overrides,
  };
}

const DEFAULT_SUMMARY: LabResultReviewSummary = {
  unverifiedCount: 4,
  verifiedCount: 12,
  rejectedCount: 1,
  unacknowledgedPanicCount: 1,
};

describe('ResultReviewScreen workstation redesign', () => {
  let container: any;
  let root: any;
  let spies: Array<{ mockRestore: () => void }> = [];
  let createdUrls: string[] = [];
  let revokedUrls: string[] = [];
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    storageMap.clear();
    currentHref = 'http://localhost:8081/result-review';
    mockWindowWidth = 1200;
    mockHookRouteParams = undefined;
    mockNavigate.mockClear();
    mockSetParams.mockClear();
    mockOpenDocument.mockClear();
    createdUrls = [];
    revokedUrls = [];

    (URL as any).createObjectURL = mock((_blob: Blob) => {
      const next = `blob:mock-preview-${createdUrls.length + 1}`;
      createdUrls.push(next);
      return next;
    });
    (URL as any).revokeObjectURL = mock((url: string) => {
      revokedUrls.push(url);
    });

    setAuthUser({
      id: 'doc-1',
      name: 'Dr. Jose Reyes',
      role: 'Doctor',
      permissions: [PERMISSIONS.labOrdersRead, PERMISSIONS.labOrdersWrite, PERMISSIONS.labResultsReview],
    });

    spies = [
      spyOn(clinicService, 'getLabResultReviewQueue').mockResolvedValue([[makeReviewItem()], null] as any),
      spyOn(clinicService, 'getLabResultReviewSummary').mockResolvedValue([DEFAULT_SUMMARY, null] as any),
      spyOn(clinicService, 'getActivePanicAlerts').mockResolvedValue([[], null] as any),
      spyOn(clinicService, 'getLabResultFileBlob').mockResolvedValue([new Blob(['png'], { type: 'image/png' }), null] as any),
      spyOn(clinicService, 'reviewLabResult').mockImplementation(async (id, payload) => [
        makeReviewItem({
          id,
          verificationState: payload.accepted ? 'Verified' : 'Rejected',
          remarks: payload.remarks ?? null,
          verifiedByName: 'Dr. Jose Reyes',
          verifiedAtUtc: '2026-12-01T10:00:00Z',
        }),
        null,
      ] as any),
      spyOn(clinicService, 'acknowledgePanicAlert').mockImplementation(async (orderId, doctorName) => [
        makePanicOrder({
          id: orderId,
          isPanicAcknowledged: true,
          panicAcknowledgedBy: doctorName,
          panicAcknowledgedAt: '2026-12-01T10:05:00Z',
        }),
        null,
      ] as any),
      spyOn(notify, 'success').mockImplementation(() => {}),
      spyOn(notify, 'error').mockImplementation(() => {}),
      spyOn(notify, 'warning').mockImplementation(() => {}),
    ];

    container = fakeDoc.createElement('div');
    fakeDoc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    for (const s of spies) {
      s.mockRestore();
    }
    spies = [];
    delete (globalThis as any).__mockAuthContext;
    (URL as any).createObjectURL = origCreateObjectURL;
    (URL as any).revokeObjectURL = origRevokeObjectURL;
    syncActiveTheme({ scheme: 'light' });
  });

  test('1. renders canonical underline Tabs with summary counts, search debounce, quick-filter chips, and Show All empty CTA', async () => {
    const queueSpy = clinicService.getLabResultReviewQueue as any;
    queueSpy.mockResolvedValueOnce([[], null]);

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    const text = getAllText(container);
    expect(text).toContain('Unverified');
    expect(text).toContain('4');
    expect(text).toContain('Verified');
    expect(text).toContain('12');
    expect(text).toContain('Rejected');
    expect(text).toContain("Show all doctors' results");

    // Clicking empty-state CTA switches scope to 'all'
    queueSpy.mockResolvedValueOnce([[makeReviewItem()], null]);
    const showAllBtn = findByTestId(container, 'result-review-show-all-btn');
    await act(async () => {
      triggerClick(showAllBtn);
      await flushMicrotasks();
    });
    expect(queueSpy).toHaveBeenLastCalledWith('Unverified', 'all', { page: 1, pageSize: 25 });
    expect(getAllText(container)).toContain('Juan Dela Cruz');
    expect(getAllText(container)).toContain('Fasting sample drawn at 07:30');

    // Quick-filter chip passes panicOnly: true
    queueSpy.mockResolvedValueOnce([[makeReviewItem({ hasPanicAlert: true })], null]);
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-chip-panic'));
      await flushMicrotasks();
    });
    expect(queueSpy).toHaveBeenLastCalledWith('Unverified', 'all', { panicOnly: true, page: 1, pageSize: 25 });

    // SearchBar debounces 250ms before querying with search param
    queueSpy.mockResolvedValueOnce([[makeReviewItem()], null]);
    const searchInput = findByTestId(container, 'result-review-search-input');
    await act(async () => {
      triggerChangeText(searchInput, 'Dela Cruz');
      await flushMicrotasks(50);
    });
    // Should not yet have fired search query before 250ms debounce
    expect(queueSpy.mock.calls.some((c: any[]) => c[2]?.search === 'Dela Cruz')).toBe(false);

    await act(async () => {
      await flushMicrotasks(260);
    });
    expect(queueSpy).toHaveBeenLastCalledWith('Unverified', 'all', {
      search: 'Dela Cruz',
      panicOnly: true,
      page: 1,
      pageSize: 25,
    });
  });

  test('2. displays Active STAT Panic Alerts banner and acknowledges verbal readback inside modal', async () => {
    const panicOrder = makePanicOrder();
    const panicReviewItem = makeReviewItem({
      id: 'res-panic-1',
      labOrderId: panicOrder.id,
      orderNumber: panicOrder.orderNumber,
      patientId: panicOrder.patientId,
      patientName: panicOrder.patientName,
      hasPanicAlert: true,
      panicAlertTriggeredAtUtc: panicOrder.panicAlertTriggeredAt,
      panicAcknowledgedAtUtc: null,
    });
    (clinicService.getActivePanicAlerts as any).mockResolvedValue([[panicOrder], null]);
    (clinicService.getLabResultReviewQueue as any).mockResolvedValue([[panicReviewItem], null]);

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    const banner = findByTestId(container, 'stat-panic-alerts-banner');
    expect(banner).toBeTruthy();
    const bannerText = getAllText(banner);
    expect(bannerText).toContain('Active STAT Panic Alerts');
    expect(bannerText).toContain('Maria Santos');
    expect(bannerText).toContain('LAB-2026-0099');
    expect(bannerText).toContain('Potassium: 6.8 mmol/L');

    // Click "Acknowledge Readback" on the panic banner
    await act(async () => {
      triggerClick(findByTestId(container, `panic-ack-open-${panicOrder.id}`));
      await flushMicrotasks();
    });

    const modal = findByTestId(container, 'result-review-detail-modal');
    expect(modal).toBeTruthy();
    expect(findByTestId(modal, 'modal-panic-unacknowledged')).toBeTruthy();
    expect(getAllText(modal)).toContain('STAT Panic · Unacknowledged');

    // Type verbal readback notes and acknowledge
    await act(async () => {
      triggerChangeText(findByTestId(modal, 'panic-readback-notes-input'), 'Called lab; patient referred to ER');
    });
    (clinicService.getActivePanicAlerts as any).mockResolvedValue([[], null]);
    await act(async () => {
      triggerClick(findByTestId(modal, 'modal-acknowledge-panic-btn'));
      await flushMicrotasks();
    });

    expect(clinicService.acknowledgePanicAlert).toHaveBeenCalledWith(
      panicOrder.id,
      'Dr. Jose Reyes',
      'Called lab; patient referred to ER',
    );
    expect(findByTestId(container, 'modal-panic-acknowledged')).toBeTruthy();
    expect(getAllText(container)).toContain('Panic acknowledged');
    expect(getAllText(container)).toContain('Dr. Jose Reyes');
    expect(findByTestId(container, 'stat-panic-alerts-banner')).toBeNull();
  });

  test('3. deep-link { orderId } searches across states/scopes and opens modal directly even when default inbox is empty', async () => {
    const verifiedPanicItem = makeReviewItem({
      id: 'res-deep-1',
      labOrderId: 'order-deep-1',
      orderNumber: 'LAB-DEEP-42',
      patientName: 'Elena Bautista',
      source: 'ClinicEzLab',
      verificationState: 'Verified',
      hasPanicAlert: true,
    });

    (clinicService.getLabResultReviewQueue as any).mockImplementation(
      async (state: string, _scope: string, opts?: any) => {
        if (opts?.orderId === 'order-deep-1' && state === 'Verified') {
          return [[verifiedPanicItem], null];
        }
        return [[], null];
      },
    );

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen, { route: { params: { orderId: 'order-deep-1' } } }));
      await flushMicrotasks(40);
    });

    const modal = findByTestId(container, 'result-review-detail-modal');
    expect(modal).toBeTruthy();
    expect(getAllText(modal)).toContain('Elena Bautista');
    expect(getAllText(modal)).toContain('LAB-DEEP-42');
    expect(mockSetParams).toHaveBeenCalledWith({ orderId: undefined });
  });

  test('4. deep-link { orderId } falls back to active panic alert when no inbox review row exists', async () => {
    const panicOnlyOrder = makePanicOrder({
      id: 'order-panic-only',
      orderNumber: 'LAB-PANIC-77',
      patientName: 'Carlos Mendoza',
    });
    (clinicService.getLabResultReviewQueue as any).mockResolvedValue([[], null]);
    (clinicService.getActivePanicAlerts as any).mockResolvedValue([[panicOnlyOrder], null]);

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen, { route: { params: { orderId: 'order-panic-only' } } }));
      await flushMicrotasks(40);
    });

    const modal = findByTestId(container, 'result-review-detail-modal');
    expect(modal).toBeTruthy();
    expect(getAllText(modal)).toContain('Carlos Mendoza');
    expect(getAllText(modal)).toContain('Potassium');
    expect(findByTestId(modal, 'modal-panic-unacknowledged')).toBeTruthy();
  });

  test('5. RBAC gates primary Review CTA on labResultsReview permission (read-only nurse sees View)', async () => {
    setAuthUser({
      id: 'nurse-1',
      name: 'Nurse Ana',
      role: 'Nurse',
      permissions: [PERMISSIONS.labOrdersRead],
    });

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    const actionBtn = findByTestId(container, 'result-review-action-res-1');
    expect(getAllText(actionBtn)).toContain('View');
    expect(getAllText(actionBtn)).not.toContain('Review');

    await act(async () => {
      triggerClick(actionBtn);
      await flushMicrotasks();
    });

    const modal = findByTestId(container, 'result-review-detail-modal');
    expect(modal).toBeTruthy();
    expect(findByTestId(modal, 'result-review-verify-btn')).toBeNull();
    expect(findByTestId(modal, 'result-review-reject-btn')).toBeNull();
    expect(findByTestId(modal, 'result-review-remarks-input')).toBeNull();
    expect(getAllText(modal)).toContain('needs the lab result review permission');
  });

  test('6. modal renders structured observations, clinical metadata, Open Patient Chart, attachment gating, and revokes inline image URL on close', async () => {
    const ghostFileItem = makeReviewItem({
      id: 'res-ghost',
      fileName: 'ghost-report.pdf',
      contentType: 'application/pdf',
      fileSizeBytes: 0,
      hasFile: false,
    });
    const imageItem = makeReviewItem({
      id: 'res-img',
      fileName: 'cbc-scan.png',
      contentType: 'image/png',
      fileSizeBytes: 51200,
      hasFile: true,
    });
    (clinicService.getLabResultReviewQueue as any).mockResolvedValue([[ghostFileItem, imageItem], null]);

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    // Open ghost-file item: attachment card must NOT render even though fileName is present
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-ghost'));
      await flushMicrotasks();
    });
    expect(findByTestId(container, 'result-review-attachment-card')).toBeNull();
    expect(getAllText(container)).toContain('No file is attached to this result.');

    // Close and open image item
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-close-btn'));
      await flushMicrotasks();
    });
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-img'));
      await flushMicrotasks(40);
    });

    const modal = findByTestId(container, 'result-review-detail-modal');
    const modalText = getAllText(modal);
    expect(findByTestId(modal, 'result-review-observations-table')).toBeTruthy();
    expect(findByTestId(modal, 'obs-row-critical-K')).toBeTruthy();
    expect(modalText).toContain('Potassium');
    expect(modalText).toContain('6.8 mmol/L');
    expect(modalText).toContain('3.5\u20135.1 mmol/L');
    expect(modalText).toContain('Critical');
    expect(modalText).toContain('Hemoglobin');
    expect(modalText).toContain('12.0 - 16.0 g/dL');
    expect(modalText).toContain('Chronic kidney disease stage 3');
    expect(modalText).toContain('Dr. Elena Cruz · PRC 0099123');

    // Inline image preview fetched blob and rendered Image
    expect(clinicService.getLabResultFileBlob).toHaveBeenCalledWith('res-img');
    const previewWrap = findByTestId(modal, 'result-review-inline-image-preview');
    expect(previewWrap).toBeTruthy();
    const imgNodes = findAll(previewWrap, (n) => n.getAttribute?.('data-rn') === 'Image');
    expect(imgNodes).toHaveLength(1);
    expect(imgNodes[0].getAttribute('data-src')).toBe('blob:mock-preview-1');

    // View file passes 3rd argument fileName to openDocument
    await act(async () => {
      triggerClick(findByTestId(modal, 'result-review-view-file-btn'));
      await flushMicrotasks();
    });
    expect(mockOpenDocument).toHaveBeenCalledWith(
      expect.stringContaining('/lab-results/res-img/file'),
      'image/png',
      'cbc-scan.png',
    );

    // Open Patient Chart navigates to Patients Diagnostics tab and revokes preview URL
    await act(async () => {
      triggerClick(findByTestId(modal, 'result-review-open-chart-btn'));
      await flushMicrotasks();
    });
    expect(mockNavigate).toHaveBeenCalledWith('Patients', {
      openPatientId: 'pat-1',
      patientId: 'pat-1',
      openChartTab: 'diagnostics',
      tab: 'diagnostics',
    });
    expect(revokedUrls).toContain('blob:mock-preview-1');
  });

  test('7. two-step Verify confirmation, remarks counter, dirty-close guard, and HTTP 400 vs 409 handling', async () => {
    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-1'));
      await flushMicrotasks();
    });

    // Type remarks and verify live character counter
    await act(async () => {
      triggerChangeText(findByTestId(container, 'result-review-remarks-input'), 'Reviewed with patient');
    });
    expect(getAllText(findByTestId(container, 'result-review-remarks-counter'))).toContain('21/1000');

    // Attempting to close with dirty remarks triggers discard guard instead of silent close
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-close-btn'));
    });
    expect(findByTestId(container, 'result-review-discard-guard')).toBeTruthy();
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-keep-editing-btn'));
    });
    expect(findByTestId(container, 'result-review-discard-guard')).toBeNull();
    expect(findByTestId(container, 'result-review-detail-modal')).toBeTruthy();

    // First click on Verify opens inline confirmation without submitting yet
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-verify-btn'));
    });
    expect(clinicService.reviewLabResult).not.toHaveBeenCalled();
    expect(findByTestId(container, 'result-review-verify-confirm')).toBeTruthy();

    // HTTP 400 error MUST keep modal open and preserve remarks
    (clinicService.reviewLabResult as any).mockResolvedValueOnce([
      null,
      { status: 400, message: 'Remarks contain invalid characters.' },
    ]);
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-confirm-verify-btn'));
      await flushMicrotasks();
    });
    expect(findByTestId(container, 'result-review-detail-modal')).toBeTruthy();
    expect(getAllText(findByTestId(container, 'result-review-inline-error'))).toContain(
      'Remarks contain invalid characters.',
    );
    expect(findByTestId(container, 'result-review-remarks-input').getAttribute('data-value')).toBe(
      'Reviewed with patient',
    );

    // HTTP 409 Conflict closes modal and triggers reload
    (clinicService.reviewLabResult as any).mockResolvedValueOnce([
      null,
      { status: 409, message: 'Already reviewed by another clinician.' },
    ]);
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-verify-btn'));
    });
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-confirm-verify-btn'));
      await flushMicrotasks();
    });
    expect(findByTestId(container, 'result-review-detail-modal')).toBeNull();

    // Re-open, test Reject blank validation, then complete successful Verify
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-1'));
      await flushMicrotasks();
    });
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-reject-btn'));
    });
    expect(getAllText(findByTestId(container, 'result-review-detail-modal'))).toContain(
      'Enter remarks explaining why this result is rejected.',
    );

    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-verify-btn'));
    });
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-confirm-verify-btn'));
      await flushMicrotasks();
    });
    expect(findByTestId(container, 'result-review-detail-modal')).toBeNull();
    expect(findByTestId(container, 'result-review-card-res-1')).toBeNull();
    expect(notify.success).toHaveBeenCalledWith('Result for Juan Dela Cruz verified.');
  });

  test('7b. narrow mobile viewport (< 640px) renders stacked card actions and accessible Open Patient Chart CTA', async () => {
    mockWindowWidth = 390;
    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    const card = findByTestId(container, 'result-review-card-res-1');
    expect(card).toBeTruthy();
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-1'));
      await flushMicrotasks();
    });

    const openChartBtn = findByTestId(container, 'result-review-open-chart-btn');
    expect(openChartBtn).toBeTruthy();
    expect(getAllText(openChartBtn)).toContain('Open Patient Chart');
  });

  test('8. state hygiene: pull-to-refresh error preserves rows, user switch clears modal, and Load more paginates', async () => {
    const page1 = Array.from({ length: 25 }, (_, i) =>
      makeReviewItem({ id: `res-p1-${i}`, orderNumber: `LAB-P1-${i}`, patientName: `Patient ${i}` }),
    );
    const page2 = [makeReviewItem({ id: 'res-p2-0', orderNumber: 'LAB-P2-0', patientName: 'Page Two Patient' })];

    const queueSpy = clinicService.getLabResultReviewQueue as any;
    queueSpy.mockImplementation(async (_state: string, _scope: string, opts?: any) => {
      if (opts?.page === 2) return [page2, null];
      return [page1, null];
    });

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    expect(findByTestId(container, 'result-review-load-more-btn')).toBeTruthy();

    // Load page 2
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-load-more-btn'));
      await flushMicrotasks();
    });
    expect(getAllText(container)).toContain('Page Two Patient');

    // Refresh failure preserves existing list instead of wiping into ErrorState
    queueSpy.mockResolvedValueOnce([null, { status: 503, message: 'Temporary server error' }]);
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-refresh-btn'));
      await flushMicrotasks();
    });
    expect(getAllText(container)).toContain('Page Two Patient');
    expect(notify.error).toHaveBeenCalledWith('Temporary server error');

    // Open modal, type draft remarks, then switch user on shared workstation
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-action-res-p1-0'));
      await flushMicrotasks();
    });
    await act(async () => {
      triggerChangeText(findByTestId(container, 'result-review-remarks-input'), 'Unsaved clinician note');
    });
    expect(findByTestId(container, 'result-review-detail-modal')).toBeTruthy();

    setAuthUser({
      id: 'doc-2',
      name: 'Dr. Liza Tan',
      role: 'Doctor',
      permissions: [PERMISSIONS.labOrdersRead, PERMISSIONS.labResultsReview],
    });
    queueSpy.mockResolvedValueOnce([[makeReviewItem({ id: 'res-doc2', patientName: 'Doc Two Patient' })], null]);

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks();
    });

    expect(findByTestId(container, 'result-review-detail-modal')).toBeNull();
    expect(getAllText(container)).toContain('Doc Two Patient');
  });

  test('9. superseded filter request never clears loading or overwrites newer results', async () => {
    let resolveFirst!: (val: any) => void;
    let resolveSecond!: (val: any) => void;
    let callCount = 0;

    (clinicService.getLabResultReviewQueue as any).mockImplementation(
      () =>
        new Promise((resolve) => {
          callCount += 1;
          if (callCount === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        }),
    );

    await act(async () => {
      root.render(React.createElement(ResultReviewScreen));
      await flushMicrotasks(10);
    });

    // Switch tab before first request finishes
    await act(async () => {
      triggerClick(findByTestId(container, 'result-review-tab-verified'));
      await flushMicrotasks(10);
    });

    // Resolve the stale first request before the second finishes
    await act(async () => {
      resolveFirst([[makeReviewItem({ id: 'stale-1', patientName: 'Stale Patient' })], null]);
      await flushMicrotasks(10);
    });
    expect(getAllText(container)).not.toContain('Stale Patient');

    // Resolve the second (active) request
    await act(async () => {
      resolveSecond([[makeReviewItem({ id: 'fresh-1', patientName: 'Fresh Verified Patient', verificationState: 'Verified' })], null]);
      await flushMicrotasks(10);
    });
    expect(getAllText(container)).toContain('Fresh Verified Patient');
    expect(getAllText(container)).not.toContain('Stale Patient');
  });

  test('10. static contracts: preserves Navigation linking, theme reactivity, and forbidden patterns', () => {
    const screenSrc = fs.readFileSync(
      path.resolve(__dirname, '../navigation/screens/ResultReview.screen.tsx'),
      'utf8',
    );
    const navSrc = fs.readFileSync(
      path.resolve(__dirname, '../navigation/Navigation.tsx'),
      'utf8',
    );
    const badgesSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/interop/InteropBadges.tsx'),
      'utf8',
    );

    // Preserved test contracts
    expect(screenSrc).not.toContain('headerSubtitle');
    expect(screenSrc).not.toMatch(/import[^;]*\bEasing\b[^;]*from\s+['"]react-native['"]/);
    expect(screenSrc).not.toContain('variant="outline"');
    expect(screenSrc).not.toContain("variant={'outline'}");
    expect(screenSrc).not.toContain('sidebarCollapsedWidth');

    // Modern primitives & hooks
    expect(screenSrc).toContain('usePersistedTab');
    expect(screenSrc).toContain('subscribeActiveTheme');
    expect(screenSrc).toContain('useUiDensity');
    expect(screenSrc).toContain('useIsolatedActionState');
    expect(screenSrc).toContain('useBreakpoint');
    expect(screenSrc).toContain('variant="underline"');
    expect(screenSrc).toContain('<SearchBar');
    expect(screenSrc).toContain('<Chip');
    expect(screenSrc).toContain('tintColor={theme.colors.primary}');
    expect(screenSrc).toContain('truncate');

    // Navigation deep link params
    expect(navSrc).toContain('state: String');
    expect(navSrc).toContain('scope: String');
    expect(navSrc).toContain('orderId: String');
    expect(navSrc).toContain('patientId: String');

    // InteropBadges live theme reactivity
    expect(badgesSrc).toContain('subscribeActiveTheme');
  });
});
