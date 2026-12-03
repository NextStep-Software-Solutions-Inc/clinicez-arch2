// token-guard:ignore-file
import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import React from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as any).__DEV__ = true;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

class MiniNode {
  nodeType: number;
  tagName: string;
  nodeName: string;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  attrs: Record<string, any> = {};
  style: Record<string, any> = {};
  dataset: Record<string, string> = {};
  listeners: Record<string, Set<Function>> = {};
  value: string = '';
  nodeValue: string = '';
  ownerDocument: any = null;
  _onChangeText?: (text: string) => void;
  _onPress?: () => void;

  constructor(nodeType: number, tagName: string, text = '', ownerDocument: any = null) {
    this.nodeType = nodeType;
    this.tagName = tagName.toUpperCase();
    this.nodeName = nodeType === 3 ? '#text' : nodeType === 8 ? '#comment' : this.tagName;
    this.nodeValue = text;
    this.ownerDocument = ownerDocument;
  }

  get children(): MiniNode[] {
    return this.childNodes.filter((c) => c.nodeType === 1);
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue;
    if (this.nodeType === 8) return '';
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.childNodes = [];
    if (val) this.appendChild(new MiniNode(3, '', String(val), this.ownerDocument));
  }

  appendChild(child: MiniNode): MiniNode {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(newNode: MiniNode, refNode: MiniNode | null): MiniNode {
    if (!refNode) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    newNode.parentNode = this;
    newNode.ownerDocument = this.ownerDocument;
    if (idx === -1) this.childNodes.push(newNode);
    else this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  removeChild(child: MiniNode): MiniNode {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name: string, val: any) {
    this.attrs[name] = String(val);
    if (name === 'value') this.value = String(val);
  }

  removeAttribute(name: string) {
    delete this.attrs[name];
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  addEventListener(type: string, fn: Function) {
    if (!this.listeners[type]) this.listeners[type] = new Set();
    this.listeners[type].add(fn);
  }

  removeEventListener(type: string, fn: Function) {
    this.listeners[type]?.delete(fn);
  }

  dispatchEvent(evt: any): boolean {
    const eventObj = {
      ...evt,
      target: evt.target ?? this,
      currentTarget: this,
      stopPropagation: () => {},
      preventDefault: () => {},
    };
    const set = this.listeners[evt.type];
    if (set) {
      for (const fn of Array.from(set)) fn(eventObj);
    }
    if (evt.bubbles !== false && this.parentNode) {
      this.parentNode.dispatchEvent({ ...eventObj, currentTarget: this.parentNode });
    }
    return true;
  }

  querySelectorAll(selector: string): MiniNode[] {
    const out: MiniNode[] = [];
    const attrMatch = selector.match(/^\[([^=\]]+)=["']?([^"'\]]+)["']?\]$/);
    const visit = (node: MiniNode) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (attrMatch) {
            if (child.getAttribute(attrMatch[1]) === attrMatch[2]) out.push(child);
          } else if (child.tagName.toLowerCase() === selector.toLowerCase()) {
            out.push(child);
          }
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): MiniNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function createMiniDom() {
  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    activeElement: null,
    head: null as any,
    body: null as any,
    documentElement: null as any,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getElementById: () => null,
    createElement(tag: string) {
      return new MiniNode(1, tag, '', doc);
    },
    createElementNS(_ns: string, tag: string) {
      return new MiniNode(1, tag, '', doc);
    },
    createTextNode(text: string) {
      return new MiniNode(3, '', text, doc);
    },
    createComment(text: string) {
      return new MiniNode(8, '', text, doc);
    },
    querySelectorAll(sel: string) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel: string) {
      return doc.body.querySelector(sel);
    },
  };
  doc.documentElement = new MiniNode(1, 'html', '', doc);
  doc.head = new MiniNode(1, 'head', '', doc);
  doc.body = new MiniNode(1, 'body', '', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    placeholder,
    testID,
    onPress,
    onChangeText,
    value,
    disabled,
  }: any) => {
    const tag = name === 'TextInput' ? 'input' : name === 'Pressable' ? 'button' : 'div';
    return React.createElement(
      tag,
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(placeholder ? { placeholder } : {}),
        ...(disabled ? { disabled: true } : {}),
        ...(tag === 'button'
          ? {
              ref: (el: any) => {
                if (el) el._onPress = disabled ? undefined : onPress;
              },
              onClick: disabled ? undefined : onPress,
            }
          : {}),
        ...(tag === 'input'
          ? {
              value: value ?? '',
              ref: (el: any) => {
                if (el) el._onChangeText = onChangeText;
              },
              onChange: (e: any) => onChangeText?.(e?.target?.value ?? ''),
            }
          : {}),
      },
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: createMockComponent('View'),
  Text: createMockComponent('Text'),
  TextInput: createMockComponent('TextInput'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: ({ visible, children }: any) => (visible ? React.createElement('div', { 'data-component': 'Modal' }, children) : null),
  Image: createMockComponent('Image'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  Switch: createMockComponent('Switch'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  RefreshControl: createMockComponent('RefreshControl'),
  Alert: { alert: () => {} },
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  processColor: (c: any) => c,
  PanResponder: { create: () => ({ panHandlers: {} }) },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
    removeAllListeners() {}
  },
  PixelRatio: { get: () => 1, roundToNearestPixel: (n: number) => Math.round(n) },
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(false),
    addEventListener: () => ({ remove: () => {} }),
  },
  I18nManager: { isRTL: false },
  UIManager: { setLayoutAnimationEnabledExperimental: () => {} },
  LayoutAnimation: { configureNext: () => {}, Presets: { easeInEaseOut: {} } },
  AppRegistry: { registerComponent: () => {}, getApplication: () => ({}) },
  Easing: {
    linear: (t: number) => t,
    ease: (t: number) => t,
    quad: (t: number) => t * t,
    cubic: (t: number) => t * t * t,
    in: (f: any) => f,
    out: (f: any) => f,
    inOut: (f: any) => f,
    bezier: () => (t: number) => t,
  },
  Touchable: { Mixin: {} },
  Dimensions: { get: () => ({ width: 1280, height: 800 }), addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    sequence: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    loop: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    spring: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    parallel: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
}));

const svgEl = (tag: string) => ({ children }: any) => React.createElement('span', { 'data-svg': tag }, children);
mock.module('react-native-svg', () => ({
  Svg: svgEl('svg'),
  Path: svgEl('path'),
  Circle: svgEl('circle'),
  Rect: svgEl('rect'),
  Line: svgEl('line'),
  Polygon: svgEl('polygon'),
  Polyline: svgEl('polyline'),
  Ellipse: svgEl('ellipse'),
  default: svgEl('svg'),
  Defs: svgEl('defs'),
  LinearGradient: svgEl('lineargradient'),
  Stop: () => null,
  ClipPath: svgEl('clippath'),
  G: svgEl('g'),
  Text: svgEl('span'),
  TSpan: svgEl('span'),
  Use: () => null,
  Mask: svgEl('mask'),
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const navDispatches: any[] = [];
mock.module('@react-navigation/native', () => ({
  useNavigation: () => ({
    dispatch: (action: any) => navDispatches.push(action),
  }),
  CommonActions: {
    navigate: (name: string, params?: any) => ({ type: 'NAVIGATE', payload: { name, params } }),
  },
}));

mock.module('@layout', () => ({
  ResponsiveLayout: ({ headerTitle, children }: any) =>
    React.createElement('div', { 'data-component': 'ResponsiveLayout' }, headerTitle, children),
}));

mock.module('../context/AuthContext', () => ({
  usePermission: () => true,
}));

mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({ isCompact: false, isMedium: false, isExpanded: true, width: 1280 }),
}));

mock.module('../context/UiDensityContext', () => ({
  useUiDensity: () => ({ multiplier: 1, density: 'comfortable' }),
}));

const notifications: Array<{ level: string; message: string }> = [];
mock.module('@utils/feedback', () => ({
  subscribeFeedback: () => () => {},
  getFeedbackState: () => ({ toasts: [], alerts: [] }),
  dismissAlert: () => {},
  dismissToast: () => {},
  resetFeedbackState: () => {},
  Alert: { alert: () => {} },
  notify: {
    info: (m: string) => notifications.push({ level: 'info', message: m }),
    success: (m: string) => notifications.push({ level: 'success', message: m }),
    warning: (m: string) => notifications.push({ level: 'warning', message: m }),
    error: (m: string) => notifications.push({ level: 'error', message: m }),
  },
}));

let cameraScannerProps: { visible: boolean; onScanned: (v: string) => void; onClose: () => void } | null = null;
mock.module('../components/CameraQrScannerModal', () => ({
  default: (props: any) => {
    cameraScannerProps = props;
    return props.visible
      ? React.createElement('div', { 'data-testid': 'mock-camera-scanner-modal' }, 'Camera Open')
      : null;
  },
}));

mock.module('../components/patient/ServiceCheckInModal', () => ({
  resolveTicketPrefix: (visitType: string) =>
    visitType === 'PreventiveHealthAssessment' ? 'S' : visitType === 'UrgentCareVisit' ? 'U' : 'C',
}));

const redeemCalls: any[] = [];
const pollCalls: string[] = [];
const checkInCalls: any[] = [];
let redeemHandler: (req: any) => Promise<[any, any]> = async () => [{ correlationId: 'corr-1', status: 'Pending' }, null];
let pollHandler: (corrId: string) => Promise<[any, any]> = async () => [null, null];
let checkInHandler: (req: any) => Promise<[any, any]> = async () => [
  { id: 'q-1', queueNumber: 'S-001', status: 'Waiting' },
  null,
];

mock.module('../services/clinicService', () => ({
  formatClinicDate: (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)),
  formatClinicTime: (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)),
  formatClinicDateTime: (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)),
  clinicService: {
    redeemShareToken: async (req: any) => {
      redeemCalls.push(req);
      return redeemHandler(req);
    },
    getShareImportStatus: async (corrId: string) => {
      pollCalls.push(corrId);
      return pollHandler(corrId);
    },
    checkInPatient: async (req: any) => {
      checkInCalls.push(req);
      return checkInHandler(req);
    },
  },
}));

const { default: ShareImportScreen } = await import('../navigation/screens/ShareImport.screen');

function makeSignedToken(pid = '7cd23fec-ac5f-5671-a975-dba2ad54669f'): string {
  const payload = btoa(
    JSON.stringify({
      v: 1,
      jti: '0123456789abcdef0123456789abcdef',
      pid,
      sc: 3,
      pu: 'Consultation',
      exp: 1999999999,
      mr: 1,
    })
  )
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${payload}.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`;
}

async function flush(ms = 25) {
  await new Promise((r) => setTimeout(r, ms));
}

describe('ShareImportScreen 2-Step Auto-Verify E2E', () => {
  let doc: any;
  let container: any;
  let root: any;

  beforeEach(() => {
    redeemCalls.length = 0;
    pollCalls.length = 0;
    checkInCalls.length = 0;
    navDispatches.length = 0;
    notifications.length = 0;
    cameraScannerProps = null;

    doc = createMiniDom();
    class FakeHTMLIFrameElement {}
    const fakeWindow = {
      document: doc,
      HTMLIFrameElement: FakeHTMLIFrameElement,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    doc.defaultView = fakeWindow;
    (globalThis as any).document = doc;
    (globalThis as any).window = fakeWindow;
    (globalThis as any).HTMLIFrameElement = FakeHTMLIFrameElement;
    container = doc.createElement('div');
    doc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await React.act(async () => {
      root.unmount();
    });
    await flush(10);
  });

  function mountScreen() {
    return React.act(async () => {
      root.render(React.createElement(ShareImportScreen));
    });
  }

  function findByTestId(id: string): MiniNode | null {
    return container.querySelector(`[data-testid="${id}"]`);
  }

  function findButtonByText(text: string): MiniNode | null {
    const buttons = container.querySelectorAll('button');
    return buttons.find((b: MiniNode) => b.textContent.includes(text)) ?? null;
  }

  async function typeInto(testId: string, value: string) {
    const input = findByTestId(testId);
    if (!input) throw new Error(`Input ${testId} not found`);
    await React.act(async () => {
      input._onChangeText?.(value);
    });
    await flush(20);
  }

  async function clickNode(node: MiniNode | null, label: string) {
    if (!node) throw new Error(`Button ${label} not found`);
    await React.act(async () => {
      node._onPress?.();
    });
    await flush(20);
  }

  test('renders inline Camera button inside input with no standalone Paste or Verify Patient button, and rejects invalid pastes without calling API', async () => {
    await mountScreen();

    expect(findByTestId('share-token-input')).not.toBeNull();
    expect(findByTestId('open-camera-scanner-btn')).not.toBeNull();
    expect(findByTestId('paste-share-token-btn')).toBeNull();
    expect(findByTestId('fetch-patient-record-btn')).toBeNull();

    // Pasting an arbitrary URL must NOT trigger verification
    await typeInto('share-token-input', 'https://google.com/search?q=clinicez');
    expect(redeemCalls.length).toBe(0);
    expect(container.textContent).toContain('Paste a valid Clinic EZ share link');
    expect(findByTestId('retry-verify-patient-btn')).toBeNull();

    // Clearing and pasting random text also must NOT trigger verification
    await typeInto('share-token-input', '');
    await typeInto('share-token-input', 'random-invalid-string-999');
    expect(redeemCalls.length).toBe(0);
    expect(container.textContent).toContain('Paste a valid Clinic EZ share link');
  });

  test('QR signed token auto-verifies -> displays Step 2 identity confirmation -> Continue with Visit checks patient into queue', async () => {
    const signedToken = makeSignedToken();
    redeemHandler = async () => [{ correlationId: 'corr-qr-1', status: 'Pending' }, null];
    pollHandler = async () => [
      {
        correlationId: 'corr-qr-1',
        status: 'Imported',
        patientId: 'pat-001',
        patientName: 'Maria Santos',
        clinicEzId: 'CE-ABCD-1234',
        itemsImported: 4,
        scopes: ['Demographics', 'Allergies'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ];
    checkInHandler = async () => [
      { id: 'q-99', queueNumber: 'S-001', status: 'Waiting' },
      null,
    ];

    await mountScreen();
    await typeInto('share-token-input', signedToken);

    // Step 1 auto-verified with addToQueue=false (zero clicks!)
    expect(redeemCalls).toEqual([
      {
        shareToken: signedToken,
        purpose: 'Consultation',
        addToQueue: false,
      },
    ]);
    expect(pollCalls).toEqual(['corr-qr-1']);

    // Step 2 displays verified patient identity for staff confirmation
    const successCard = findByTestId('share-import-success-card');
    expect(successCard).not.toBeNull();
    expect(successCard!.textContent).toContain('Maria Santos');
    expect(successCard!.textContent).toContain('CE-ABCD-1234');
    expect(successCard!.textContent).toContain('Demographics');
    expect(successCard!.textContent).toContain('Allergies');

    // Select Health Screening & enter chief complaint, then click Continue with Visit
    await clickNode(findButtonByText('Health Screening'), 'Health Screening');
    await typeInto('share-chief-complaint-input', 'Annual checkup');
    await clickNode(findByTestId('continue-with-visit-btn'), 'Continue with Visit');

    expect(checkInCalls).toEqual([
      {
        patientId: 'pat-001',
        patientName: 'Maria Santos',
        visitType: 'PreventiveHealthAssessment',
        priority: 'Routine',
        chiefComplaint: 'Annual checkup',
        seriesPrefix: 'S',
        allowDuplicateActive: false,
      },
    ]);

    const queueBanner = findByTestId('share-import-queue-banner');
    expect(queueBanner).not.toBeNull();
    expect(queueBanner!.textContent).toContain('Queue S-001');
  });

  test('One-Time Code auto-verifies when both fields complete -> Just Import opens patient chart without queueing', async () => {
    redeemHandler = async () => [{ correlationId: 'corr-code-1', status: 'Pending' }, null];
    pollHandler = async () => [
      {
        correlationId: 'corr-code-1',
        status: 'Imported',
        patientId: 'pat-002',
        patientName: 'Juan Dela Cruz',
        clinicEzId: 'CE-8W0Q-ZK8Y',
        itemsImported: 2,
        scopes: ['Demographics'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ];

    await mountScreen();
    await clickNode(findButtonByText('One-Time Code'), 'One-Time Code tab');
    expect(findByTestId('paste-share-code-btn')).toBeNull();

    // Partial input (only ID) does NOT verify yet
    await typeInto('share-clinicez-id-input', 'ce8w0qzk8y');
    expect(redeemCalls.length).toBe(0);

    // Partial code (5 chars) does NOT verify yet
    await typeInto('share-one-time-code-input', 'WXYZ5');
    expect(redeemCalls.length).toBe(0);

    // Completing 8-character code auto-verifies immediately with zero clicks
    await typeInto('share-one-time-code-input', 'wxyz5678');
    expect(redeemCalls).toEqual([
      {
        clinicEzId: 'CE-8W0Q-ZK8Y',
        code: 'WXYZ-5678',
        purpose: 'Consultation',
        addToQueue: false,
      },
    ]);

    expect(findByTestId('share-import-success-card')!.textContent).toContain('Juan Dela Cruz');

    // Click "Just Import · Open Chart" -> navigates directly and NEVER queues
    await clickNode(findByTestId('just-import-open-chart-btn'), 'Just Import · Open Chart');
    expect(checkInCalls.length).toBe(0);
    expect(navDispatches).toContainEqual({
      type: 'NAVIGATE',
      payload: { name: 'Patients', params: { openPatientId: 'pat-002' } },
    });
  });

  test('Denied one-time code shows direct result card without infinite retry loop and resets cleanly', async () => {
    redeemHandler = async () => [{ correlationId: 'corr-denied-1', status: 'Pending' }, null];
    pollHandler = async () => [
      {
        correlationId: 'corr-denied-1',
        status: 'Denied',
        denialReason: 'Invalid or expired one-time code',
        itemsImported: 0,
        scopes: [],
      },
      null,
    ];

    await mountScreen();
    await clickNode(findButtonByText('One-Time Code'), 'One-Time Code tab');
    await typeInto('share-clinicez-id-input', 'CE-8W0Q-ZK8Y');
    await typeInto('share-one-time-code-input', 'AAAABBBB');
    await flush(40);

    expect(redeemCalls.length).toBe(1);
    const errorCard = findByTestId('share-import-error-card');
    expect(errorCard).not.toBeNull();
    expect(errorCard!.textContent).toContain('Access denied');
    expect(errorCard!.textContent).toContain('Invalid or expired one-time code');

    await clickNode(findByTestId('retry-after-denied-btn'), 'Try Another Code');
    expect(findByTestId('share-import-error-card')).toBeNull();
  });

  test('Inline Camera button opens scanner; invalid QR is blocked client-side while valid Clinic EZ share link auto-verifies', async () => {
    const signedToken = makeSignedToken();
    redeemHandler = async () => [{ correlationId: 'corr-cam-1', status: 'Pending' }, null];
    pollHandler = async () => [
      {
        correlationId: 'corr-cam-1',
        status: 'Imported',
        patientId: 'pat-003',
        patientName: 'Elena Reyes',
        clinicEzId: 'CE-9999-8888',
        itemsImported: 3,
        scopes: ['Demographics'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ];

    await mountScreen();
    await clickNode(findByTestId('open-camera-scanner-btn'), 'Inline Camera button');
    expect(findByTestId('mock-camera-scanner-modal')).not.toBeNull();

    // Non-Clinic-EZ QR code is rejected without calling API
    await React.act(async () => {
      cameraScannerProps?.onScanned('https://example-restaurant.com/menu');
    });
    await flush(20);
    expect(redeemCalls.length).toBe(0);
    expect(container.textContent).toContain('not a valid Clinic EZ patient share code');

    // Valid Clinic EZ share link auto-verifies immediately
    await React.act(async () => {
      cameraScannerProps?.onScanned(`https://app.clinicez.ph/share?token=${signedToken}`);
    });
    await flush(20);
    expect(redeemCalls.length).toBe(1);
    expect(redeemCalls[0].shareToken).toBe(signedToken);
    expect(findByTestId('share-import-success-card')!.textContent).toContain('Elena Reyes');
  });
});
