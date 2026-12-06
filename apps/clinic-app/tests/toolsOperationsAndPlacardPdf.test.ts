// token-guard:ignore-file
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import React from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as any).__DEV__ = true;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// ── Minimal DOM Harness for React 19 createRoot in Bun ────────────────────────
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
  _onSubmitEditing?: () => void;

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
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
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
      this.parentNode.dispatchEvent(eventObj);
    }
    return true;
  }

  focus() {}
  blur() {}

  querySelectorAll(selector: string): MiniNode[] {
    const out: MiniNode[] = [];
    const attrMatch = selector.match(/^\[([^=\]]+)="([^"]+)"\]$/);
    const matches = (n: MiniNode): boolean => {
      if (n.nodeType !== 1) return false;
      if (attrMatch) {
        return n.getAttribute(attrMatch[1]) === attrMatch[2];
      }
      return n.tagName.toLowerCase() === selector.toLowerCase();
    };
    const walk = (n: MiniNode) => {
      for (const c of n.childNodes) {
        if (matches(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MiniNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function createMiniDom() {
  const doc: any = new MiniNode(9, '#document');
  doc.documentElement = new MiniNode(1, 'html', '', doc);
  doc.head = new MiniNode(1, 'head', '', doc);
  doc.body = new MiniNode(1, 'body', '', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.appendChild(doc.documentElement);
  doc.createElement = (tag: string) => new MiniNode(1, tag, '', doc);
  doc.createElementNS = (_ns: string, tag: string) => new MiniNode(1, tag, '', doc);
  doc.createTextNode = (text: string) => new MiniNode(3, '', String(text), doc);
  doc.createComment = (text: string) => new MiniNode(8, '', String(text), doc);
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  doc.activeElement = doc.body;
  return doc;
}

// ── React Native & Expo Mocks ─────────────────────────────────────────────────
const createMockComponent = (name: string) => {
  const Comp = React.forwardRef(
    (
      {
        children,
        testID,
        accessibilityLabel,
        accessibilityRole,
        accessibilityState,
        disabled,
        onPress,
        onChangeText,
        onSubmitEditing,
        value,
        placeholder,
        style,
      }: any,
      ref: any
    ) => {
      const nodeRef = React.useRef<any>(null);
      React.useImperativeHandle(ref, () => ({ focus: () => {}, blur: () => {} }));
      React.useEffect(() => {
        if (nodeRef.current) {
          nodeRef.current._onPress = onPress;
          nodeRef.current._onChangeText = onChangeText;
          nodeRef.current._onSubmitEditing = onSubmitEditing;
          nodeRef.current._style = style;
        }
      });

      const tag =
        name === 'Pressable' || name === 'TouchableOpacity'
          ? 'button'
          : name === 'TextInput'
            ? 'input'
            : 'div';

      return React.createElement(
        tag,
        {
          ref: nodeRef,
          'data-component': name,
          ...(testID ? { 'data-testid': testID } : {}),
          ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
          ...(accessibilityRole ? { role: accessibilityRole } : {}),
          ...(disabled !== undefined ? { 'data-disabled': String(Boolean(disabled)) } : {}),
          ...(accessibilityState
            ? { 'data-accessibility-state': JSON.stringify(accessibilityState) }
            : {}),
          ...(value !== undefined ? { value: String(value), onChange: () => {} } : {}),
          ...(placeholder ? { placeholder } : {}),
          ...(onPress ? { onClick: onPress } : {}),
        },
        tag === 'input' ? undefined : children
      );
    }
  );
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
  RefreshControl: createMockComponent('RefreshControl'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: createMockComponent('Modal'),
  Image: createMockComponent('Image'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  Switch: createMockComponent('Switch'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  Linking: { openURL: async () => {}, canOpenURL: async () => true },
  Alert: { alert: () => {} },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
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
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
}));

mock.module('react-native-svg', () => ({
  Svg: ({ children, width, height, viewBox }: any) =>
    React.createElement('svg', { 'data-svg': 'svg', width, height, viewBox }, children),
  Rect: ({ width, height, fill }: any) =>
    React.createElement('rect', { 'data-svg': 'rect', width, height, fill }),
  Path: ({ d, fill }: any) =>
    React.createElement('path', { 'data-svg': 'path', d, fill }),
  G: ({ children, transform }: any) =>
    React.createElement('g', { 'data-svg': 'g', transform }, children),
  Circle: ({ fill, stroke }: any) =>
    React.createElement('circle', { 'data-svg': 'circle', fill, stroke }),
  Line: ({ stroke }: any) =>
    React.createElement('line', { 'data-svg': 'line', stroke }),
  Polyline: ({ stroke }: any) =>
    React.createElement('polyline', { 'data-svg': 'polyline', stroke }),
  Polygon: ({ fill, stroke }: any) =>
    React.createElement('polygon', { 'data-svg': 'polygon', fill, stroke }),
  Ellipse: ({ fill, stroke }: any) =>
    React.createElement('ellipse', { 'data-svg': 'ellipse', fill, stroke }),
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  ClipPath: ({ children }: any) => children,
  Mask: ({ children }: any) => children,
  Text: ({ children }: any) => React.createElement('span', {}, children),
  TSpan: ({ children }: any) => React.createElement('span', {}, children),
  Use: () => null,
  default: ({ children }: any) => React.createElement('svg', {}, children),
}));

mock.module('expo-clipboard', () => ({
  setStringAsync: async () => {},
  getStringAsync: async () => '',
}));

mock.module('expo-print', () => ({
  printAsync: async () => {},
  printToFileAsync: async () => ({ uri: 'file://mock/placard.pdf' }),
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));
mock.module('@constants/fonts', () => ({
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
  ResponsiveLayout: ({ headerTitle, actions, children }: any) =>
    React.createElement(
      'div',
      { 'data-component': 'ResponsiveLayout' },
      React.createElement('div', { 'data-testid': 'layout-header-title' }, headerTitle),
      Array.isArray(actions)
        ? actions.map((action: any) => {
            const btnRef = React.createRef<any>();
            return React.createElement(
              'button',
              {
                key: action.id,
                ref: (el: any) => {
                  if (el) el._onPress = action.onPress;
                  (btnRef as any).current = el;
                },
                'data-testid': `header-action-${action.id}`,
                onClick: action.onPress,
              },
              action.label
            );
          })
        : null,
      children
    ),
}));

mock.module('../context/AuthContext', () => ({
  usePermission: () => true,
}));

mock.module('../context/UiDensityContext', () => ({
  useUiDensity: () => ({ density: 'comfortable', multiplier: 1, cardPadding: 16 }),
}));

mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({ isCompact: false, isMedium: false, isExpanded: true, width: 1280 }),
}));
mock.module('@utils/useBreakpoint', () => ({
  useBreakpoint: () => ({ isCompact: false, isMedium: false, isExpanded: true, width: 1280 }),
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

mock.module('../components/CameraQrScannerModal', () => ({
  default: () => null,
}));
mock.module('../components/patient/ServiceCheckInModal', () => ({
  resolveTicketPrefix: () => 'C',
}));

const { theme, syncActiveTheme } = await import('../constants/theme');
const { clinicService } = await import('../services/clinicService');
const {
  buildReceptionPlacardHtml,
  resolveReceptionPlacardPrintPalette,
} = await import('../components/settings/receptionPlacardHtml');
const {
  buildReceptionPlacardPdfBytes,
  hexToPdfRgb,
} = await import('../components/settings/receptionPlacardPdf');
const {
  default: OperationsUtilitiesSection,
  resolveLocalLanTvUrl,
} = await import('../components/tools/OperationsUtilitiesSection');
const {
  default: WaitingAreaTvSettingsCard,
} = await import('../components/settings/WaitingAreaTvSettingsCard');
const {
  buildCloudTvDisplayUrl,
  resolveTvDisplaySlugs,
} = await import('../utils/queueDisplayRoute');
const {
  formatPrintedJoinCodeExpiration,
  parsePersistedJoinCodeExpiration,
} = await import('../components/settings/joinLinkUtils');
const {
  generateQrMatrix,
} = await import('../components/settings/qrGenerator');
const {
  default: ShareImportScreen,
  resolveInitialShareImportInput,
} = await import('../navigation/screens/ShareImport.screen');

async function flush(ms = 25) {
  await new Promise((r) => setTimeout(r, ms));
}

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

// =============================================================================
// 1. Reception Placard PDF & HTML Light Print Palette (Zero NaN & Dark-Mode Safe)
// =============================================================================
describe('1. Reception Placard PDF & HTML Light Print Palette', () => {
  const originalThemeColors = { ...theme.colors };

  afterEach(() => {
    Object.assign(theme.colors, originalThemeColors);
    syncActiveTheme({ brandColorHex: '#0D6963', userBrandColorHex: null, scheme: 'light' });
  });

  test('1.1 hexToPdfRgb defensively unwraps CSS var(--ez-..., #FALLBACK), rgb/rgba, 3-digit hex, and invalid values with zero NaN', () => {
    expect(hexToPdfRgb('var(--ez-surface, #FFFFFF)')).toBe('1.000 1.000 1.000');
    expect(hexToPdfRgb('var(--ez-text, #0F172A)')).toBe('0.059 0.090 0.165');
    expect(hexToPdfRgb('var(--ez-primary, #0D6963)')).toBe('0.051 0.412 0.388');
    expect(hexToPdfRgb('var(--ez-shadow-sm, rgba(15, 23, 42, 0.04))')).toBe('0.059 0.090 0.165');
    expect(hexToPdfRgb('#fff')).toBe('1.000 1.000 1.000');
    expect(hexToPdfRgb('var(--ez-broken)')).toBe('0.059 0.090 0.165');
    expect(hexToPdfRgb('transparent')).toBe('0.059 0.090 0.165');
    expect(hexToPdfRgb('')).toBe('0.059 0.090 0.165');

    for (const sample of [
      'var(--ez-surface, #FFFFFF)',
      'var(--ez-missing)',
      'not-a-color',
      'rgba(255, 0, 128, 0.5)',
      '#abc',
    ]) {
      expect(hexToPdfRgb(sample)).not.toContain('NaN');
    }
  });

  test('1.2 buildReceptionPlacardPdfBytes emits ZERO NaN even when theme.colors holds Web CSS var(--ez-...) strings', () => {
    // Simulate live Web DOM theme.colors containing CSS custom property references
    const cssVarMap: Record<string, string> = {};
    for (const key of Object.keys(theme.colors)) {
      const kebab = key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
      cssVarMap[key] = `var(--ez-${kebab}, ${(originalThemeColors as any)[key]})`;
    }
    Object.assign(theme.colors, cssVarMap);

    const bytes = buildReceptionPlacardPdfBytes({
      facilityName: 'Sunrise Family Clinic',
      qrUrl: 'https://portal.clinicez.ph/join?code=SUN2026',
      joinCode: 'SUN2026',
      expiresAtFormatted: 'Dec 31, 2026',
      letterhead: {
        header: 'Sunrise Family Clinic',
        subHeader: 'Primary Care & Diagnostics',
        address: '123 Ayala Ave, Makati',
        contact: '(02) 8123-4567',
      },
    });

    const pdfText = new TextDecoder().decode(bytes);
    expect(pdfText.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdfText.endsWith('%%EOF\n')).toBe(true);
    expect(pdfText).not.toContain('NaN');
    expect(pdfText).not.toContain('var(--ez-');
    // Page background & QR box remain crisp white (1.000 1.000 1.000 rg)
    expect(pdfText).toContain('1.000 1.000 1.000 rg\n0 0 612 792 re f');
    // QR modules remain crisp dark ink (0.059 0.090 0.165 rg)
    expect(pdfText).toContain('0.059 0.090 0.165 rg');
  });

  test('1.3 Both PDF and HTML strictly preserve Light Print Colors and dark-on-white QR in Dark Mode', () => {
    syncActiveTheme({ brandColorHex: '#4F46E5', scheme: 'dark' });
    // Sanity check: active native dark theme has dark surface (#0F172A) and light text (#F8FAFC)
    expect(theme.colors.surface).toBe('#0F172A');
    expect(theme.colors.text).toBe('#F8FAFC');

    const printPalette = resolveReceptionPlacardPrintPalette();
    expect(printPalette.surface).toBe('#FFFFFF');
    expect(printPalette.text).toBe('#0F172A');
    expect(printPalette.qrBackground).toBe('#FFFFFF');
    expect(printPalette.qrForeground).toBe('#0F172A');
    expect(printPalette.primary).toBe('#4F46E5');

    const pdfBytes = buildReceptionPlacardPdfBytes({
      facilityName: 'Night Shift Clinic',
      qrUrl: 'https://portal.clinicez.ph/join/nightshift/main',
      joinCode: 'DARK1234',
    });
    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText).not.toContain('NaN');
    // Page fill must be white (#FFFFFF -> 1.000 1.000 1.000), NOT dark surface #0F172A
    expect(pdfText).toContain('1.000 1.000 1.000 rg\n0 0 612 792 re f');
    expect(pdfText).not.toContain('0.059 0.090 0.165 rg\n0 0 612 792 re f');

    const html = buildReceptionPlacardHtml({
      facilityName: 'Night Shift Clinic',
      qrUrl: 'https://portal.clinicez.ph/join/nightshift/main',
      joinCode: 'DARK1234',
    });
    expect(html).not.toContain('var(--ez-');
    expect(html).toContain('color-scheme: light;');
    expect(html).toContain('background: #FFFFFF;');
    expect(html).toContain('color: #0F172A;');
    expect(html).toContain('fill="#FFFFFF"');
    expect(html).toContain('fill="#0F172A"');
    expect(html).toContain('#4F46E5');
  });
});

// =============================================================================
// 2. Waiting TV Slug Resolution, Settings/Tools Parity & Native LAN URL
// =============================================================================
describe('2. resolveLocalLanTvUrl & Waiting TV Slug Resolution', () => {
  test('2.1 Uses window origin when available on Web, preserving protocol and port', () => {
    expect(
      resolveLocalLanTvUrl({
        windowOrigin: 'https://nextstep.clinic.clinicez.ph:8443',
        clinicWebUrl: 'https://other.clinicez.ph',
        portalBaseUrl: 'https://portal.clinicez.ph',
      })
    ).toBe('https://nextstep.clinic.clinicez.ph:8443/#/queue-display');
  });

  test('2.2 On Native (no windowOrigin), derives from EXPO_PUBLIC_CLINIC_WEB_URL or portalBaseUrl — never :5245 or hardcoded :3000', () => {
    const fromClinicWeb = resolveLocalLanTvUrl({
      windowOrigin: null,
      clinicWebUrl: 'https://nextstep.clinic.myhospital.ph:8443/app',
      portalBaseUrl: 'https://portal.myhospital.ph',
    });
    expect(fromClinicWeb).toBe('https://nextstep.clinic.myhospital.ph:8443/#/queue-display');
    expect(fromClinicWeb).not.toContain(':5245');
    expect(fromClinicWeb).not.toContain(':3000');

    const fromPortalFallback = resolveLocalLanTvUrl({
      windowOrigin: null,
      clinicWebUrl: null,
      portalBaseUrl: 'https://portal.myhospital.ph',
    });
    expect(fromPortalFallback).toBe('https://portal.myhospital.ph/#/queue-display');
    expect(fromPortalFallback).not.toContain(':5245');
    expect(fromPortalFallback).not.toContain(':3000');

    expect(
      resolveLocalLanTvUrl({
        windowOrigin: null,
        clinicWebUrl: null,
        portalBaseUrl: null,
      })
    ).toBe('/#/queue-display');
  });

  test('2.3 resolveTvDisplaySlugs NEVER fabricates duplicate tenant/facility slugs when one slug is missing', () => {
    const sampleGuid = '476a9086-c0eb-4aef-8ec6-49bb1cfd17c6';

    // Missing facilitySlug with valid tenantSlug -> facilitySlug stays '' (never /queue-display/acme/acme)
    expect(resolveTvDisplaySlugs({ tenantSlug: 'acme', facilitySlug: null }, null)).toEqual({
      tenantSlug: 'acme',
      facilitySlug: '',
    });
    expect(
      buildCloudTvDisplayUrl('https://portal.clinicez.ph', { tenantSlug: 'acme', facilitySlug: null }, null)
    ).toBe('');

    // Missing tenantSlug with valid facilitySlug -> tenantSlug stays '' (never /queue-display/lobby/lobby)
    expect(resolveTvDisplaySlugs({ tenantId: sampleGuid, tenantSlug: null, facilitySlug: 'lobby' }, null)).toEqual({
      tenantSlug: '',
      facilitySlug: 'lobby',
    });
    expect(
      buildCloudTvDisplayUrl('https://portal.clinicez.ph', { tenantId: sampleGuid, tenantSlug: null, facilitySlug: 'lobby' }, null)
    ).toBe('');

    // GUID tenantSlug rejected cleanly
    expect(
      resolveTvDisplaySlugs({ tenantSlug: sampleGuid, facilitySlug: 'main' }, { tenantSlug: null, facilitySlug: 'nextstep' })
    ).toEqual({
      tenantSlug: '',
      facilitySlug: 'main',
    });

    // Both valid -> constructs canonical Cloud TV display URL
    expect(
      buildCloudTvDisplayUrl('https://portal.clinicez.ph', { tenantSlug: 'acme', facilitySlug: 'downtown' }, null)
    ).toBe('https://portal.clinicez.ph/queue-display/acme/downtown');
  });
});

// =============================================================================
// 3. OperationsUtilitiesSection: Non-Admin Summary, Dark QR, Disabled Consistency & Share Handoff
// =============================================================================
describe('3. OperationsUtilitiesSection Runtime Behavior', () => {
  let doc: any;
  let container: any;
  let root: any;
  const origGetOperationsSummary = clinicService.getOperationsSummary;
  const origWindow = (globalThis as any).window;
  const origDocument = (globalThis as any).document;

  beforeEach(() => {
    notifications.length = 0;
    doc = createMiniDom();
    class FakeHTMLIFrameElement {}
    const fakeWindow: any = {
      document: doc,
      HTMLIFrameElement: FakeHTMLIFrameElement,
      location: {
        origin: 'https://nextstep.clinic.clinicez.ph',
        hostname: 'nextstep.clinic.clinicez.ph',
        protocol: 'https:',
        pathname: '/tools',
        search: '',
        hash: '',
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      open: () => null,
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
    clinicService.getOperationsSummary = origGetOperationsSummary;
    delete (globalThis as any).__mockClinicContext;
    (globalThis as any).window = origWindow;
    (globalThis as any).document = origDocument;
    syncActiveTheme({ brandColorHex: '#0D6963', userBrandColorHex: null, scheme: 'light' });
  });

  test('3.1 Non-admin (settings=null) shows skeleton while loading (never fabricating Active/Open Check-In), then consumes getOperationsSummary and re-fetches on refreshSignal', async () => {
    let resolveSummary!: (val: any) => void;
    let fetchCount = 0;
    clinicService.getOperationsSummary = (async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return new Promise((resolve) => {
          resolveSummary = resolve;
        });
      }
      return [
        {
          clinicId: 'c-1',
          tenantId: 't-1',
          clinicName: 'CDO Wellness Clinic',
          tenantSlug: 'cdo-wellness',
          facilitySlug: 'downtown',
          isJoinEnabled: true,
          joinCode: 'NEXT9999',
          joinCodeExpiresAt: null,
          tvDisplayMaskPatientNames: false,
          tvDisplayPin: '4321',
          tvDisplayShowPhysicianName: false,
          isPhilHealthConfigured: true,
          letterheadHeader: 'CDO Wellness Clinic',
          letterheadSubHeader: 'Outpatient Center',
          letterheadAddress: 'Divisoria, CDO',
          letterheadContact: '0917-111-2222',
        },
        null,
      ];
    }) as any;

    (globalThis as any).__mockClinicContext = {
      facilityName: '',
      letterhead: { header: '', subHeader: '', address: '', contact: '', footer: '' },
      settings: null,
      license: null,
      workspaceProfile: null,
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
          refreshSignal: 0,
        })
      );
    });

    // While loading: must NOT fabricate Active / Open Check-In / /join/clinic/main
    expect(fetchCount).toBe(1);
    expect(container.textContent).not.toContain('Active');
    expect(container.textContent).not.toContain('Open Check-In');
    expect(container.textContent).not.toContain('/join/clinic/main');

    // Resolve first summary response
    await React.act(async () => {
      resolveSummary([
        {
          clinicId: 'c-1',
          tenantId: 't-1',
          clinicName: 'CDO Wellness Clinic',
          tenantSlug: 'cdo-wellness',
          facilitySlug: 'downtown',
          isJoinEnabled: true,
          joinCode: 'CARE2026',
          joinCodeExpiresAt: null,
          tvDisplayMaskPatientNames: false,
          tvDisplayPin: '4321',
          tvDisplayShowPhysicianName: false,
          isPhilHealthConfigured: true,
          letterheadHeader: 'CDO Wellness Clinic',
        },
        null,
      ]);
      await flush(15);
    });

    expect(container.textContent).toContain('CDO Wellness Clinic');
    expect(container.textContent).toContain('CARE2026');
    expect(container.querySelector('[data-testid="placard-join-url-text"]')?.textContent).toContain(
      '/join/cdo-wellness/downtown'
    );
    expect(container.querySelector('[data-testid="placard-join-url-text"]')?.textContent).not.toContain(
      'code=CARE2026'
    );

    // Increment refreshSignal -> triggers re-fetch of operations summary
    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
          refreshSignal: 1,
        })
      );
      await flush(15);
    });

    expect(fetchCount).toBe(2);
    expect(container.textContent).toContain('NEXT9999');

    // Switch to waiting-tv tool -> verifies real TV badges & Cloud TV slug from operationsSummary
    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'waiting-tv',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
          refreshSignal: 1,
        })
      );
      await flush(15);
    });

    expect(container.textContent).toContain('Full Names Shown');
    expect(container.textContent).toContain('TV PIN Enabled');
    expect(container.textContent).toContain('Room / Station Only');
    expect(container.querySelector('[data-testid="cloud-tv-url-text"]')?.textContent).toContain(
      '/queue-display/cdo-wellness/downtown'
    );
  });

  test('3.2 Non-admin operations summary fetch failure shows inline warning + Retry button and never fabricates Active status', async () => {
    let attempts = 0;
    clinicService.getOperationsSummary = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return [null, { message: 'Network unavailable' }];
      }
      return [
        {
          clinicId: 'c-2',
          tenantId: 't-2',
          clinicName: 'Recovered Clinic',
          tenantSlug: 'recovered',
          facilitySlug: 'main',
          isJoinEnabled: true,
          joinCode: null,
          joinCodeExpiresAt: null,
          tvDisplayMaskPatientNames: true,
          tvDisplayPin: null,
          tvDisplayShowPhysicianName: true,
          isPhilHealthConfigured: false,
        },
        null,
      ];
    }) as any;

    (globalThis as any).__mockClinicContext = {
      facilityName: '',
      letterhead: { header: '', subHeader: '', address: '', contact: '', footer: '' },
      settings: null,
      license: null,
      workspaceProfile: null,
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
        })
      );
      await flush(20);
    });

    expect(container.querySelector('[data-testid="operations-config-error-banner"]')).not.toBeNull();
    expect(container.textContent).toContain('Network unavailable');
    expect(container.textContent).not.toContain('Open Check-In');
    expect(container.textContent).not.toContain('/join/clinic/main');

    const retryBtn = container.querySelector('[data-testid="operations-config-retry-btn"]');
    expect(retryBtn).not.toBeNull();
    await React.act(async () => {
      retryBtn._onPress?.();
      await flush(20);
    });

    expect(attempts).toBe(2);
    expect(container.querySelector('[data-testid="operations-config-error-banner"]')).toBeNull();
    expect(container.textContent).toContain('Recovered Clinic');
    expect(container.querySelector('[data-testid="placard-join-url-text"]')?.textContent).toContain(
      '/join/recovered/main'
    );
  });

  test('3.3 Dark mode QR <Svg> renders crisp dark modules (#0F172A) on white (#FFFFFF) and walk-in disabled disables both Print & Copy', async () => {
    syncActiveTheme({ brandColorHex: '#0D6963', scheme: 'dark' });

    (globalThis as any).__mockClinicContext = {
      facilityName: 'Dark Mode Clinic',
      letterhead: { header: 'Dark Mode Clinic', subHeader: '', address: '', contact: '', footer: '' },
      settings: {
        id: 'set-dark',
        tenantId: 't-dark',
        clinicId: 'c-dark',
        clinicName: 'Dark Mode Clinic',
        tenantSlug: 'dark-clinic',
        facilitySlug: 'main',
        isJoinEnabled: false,
        joinCode: 'PAUSED88',
        joinCodeExpiresAt: null,
        tvDisplayMaskPatientNames: true,
        tvDisplayShowPhysicianName: true,
      },
      license: null,
      workspaceProfile: null,
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
        })
      );
      await flush(15);
    });

    const qrFrame = container.querySelector('[data-testid="operations-qr-frame"]');
    expect(qrFrame).not.toBeNull();
    const svgRect = qrFrame?.querySelector('[data-svg="rect"]');
    const svgPath = qrFrame?.querySelector('[data-svg="path"]');
    expect(svgRect?.getAttribute('fill')).toBe('#FFFFFF');
    expect(svgPath?.getAttribute('fill')).toBe('#0F172A');

    // Walk-in disabled consistency: BOTH Print QR Poster PDF and Copy Join Link are disabled
    const printBtn = container.querySelector('[data-testid="print-placard-pdf-btn"]');
    const copyBtn = container.querySelector('[data-testid="copy-placard-join-link-btn"]');
    expect(printBtn?.getAttribute('data-disabled')).toBe('true');
    expect(copyBtn?.getAttribute('data-disabled')).toBe('true');
    expect(container.querySelector('[data-testid="placard-paused-banner"]')).not.toBeNull();
  });

  test('3.4 Quick share input hands off trimmed code/link and immediately clears input state', async () => {
    const handedOff: Array<string | undefined> = [];
    (globalThis as any).__mockClinicContext = {
      facilityName: 'Desk Clinic',
      letterhead: { header: 'Desk Clinic', subHeader: '', address: '', contact: '', footer: '' },
      settings: {
        id: 'set-1',
        tenantId: 't-1',
        clinicId: 'c-1',
        clinicName: 'Desk Clinic',
        isJoinEnabled: true,
      },
      license: null,
      workspaceProfile: null,
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'share-import',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: (val?: string) => handedOff.push(val),
        })
      );
    });

    const input = container.querySelector('[data-testid="quick-share-token-input"]');
    expect(input).not.toBeNull();

    await React.act(async () => {
      input._onChangeText?.('  ABC123  ');
    });
    expect(container.querySelector('[data-testid="quick-share-token-input"]')?.value).toBe(
      '  ABC123  '
    );

    await React.act(async () => {
      input._onSubmitEditing?.();
    });

    expect(handedOff).toEqual(['ABC123']);
    // Cleared immediately after handoff
    expect(container.querySelector('[data-testid="quick-share-token-input"]')?.value).toBe('');
  });

  test('3.5 Preserves exact persisted joinCodeExpiresAt (zero drift, paper-safe clinic timezone) and guards expired passcodes', async () => {
    // 21 hours in the future — previously snapped to 24h (+3h drift!)
    const exactIso = new Date(Date.now() + 21 * 3600 * 1000).toISOString();
    const expectedFormatted = formatPrintedJoinCodeExpiration(exactIso, 'Asia/Manila');
    expect(expectedFormatted).not.toContain('(in ');
    expect(expectedFormatted).not.toBe('Expired');
    expect(parsePersistedJoinCodeExpiration(exactIso)?.toISOString()).toBe(exactIso);

    (globalThis as any).__mockClinicContext = {
      facilityName: 'Manila Wellness Clinic',
      letterhead: { header: 'Manila Wellness Clinic', subHeader: '', address: '', contact: '', footer: '' },
      timeZoneId: 'Asia/Manila',
      settings: {
        id: 'set-exp-1',
        tenantId: 't-exp',
        clinicId: 'c-exp',
        clinicName: 'Manila Wellness Clinic',
        tenantSlug: 'manila-wellness',
        facilitySlug: 'main',
        isJoinEnabled: true,
        joinCode: 'ACTIVE99',
        joinCodeExpiresAt: exactIso,
      },
      license: null,
      workspaceProfile: null,
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
        })
      );
      await flush(15);
    });

    const expiryText = container.querySelector('[data-testid="placard-expiry-text"]')?.textContent ?? '';
    expect(expiryText).toContain(expectedFormatted);
    expect(expiryText).not.toContain('(in ');
    expect(container.querySelector('[data-testid="placard-expired-banner"]')).toBeNull();
    expect(container.querySelector('[data-testid="print-placard-pdf-btn"]')?.getAttribute('data-disabled')).toBe('false');
    expect(container.querySelector('[data-testid="copy-placard-join-link-btn"]')?.getAttribute('data-disabled')).toBe('false');

    // Now render with an EXPIRED passcode while isJoinEnabled=true
    const expiredIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    (globalThis as any).__mockClinicContext = {
      ...(globalThis as any).__mockClinicContext,
      settings: {
        ...(globalThis as any).__mockClinicContext.settings,
        joinCode: 'EXPIRED9',
        joinCodeExpiresAt: expiredIso,
      },
    };

    await React.act(async () => {
      root.render(
        React.createElement(OperationsUtilitiesSection, {
          activeTool: 'reception-placard',
          onSelectTool: () => {},
          canImportPatient: true,
          canViewSettings: false,
          onOpenShareImport: () => {},
        })
      );
      await flush(15);
    });

    expect(container.textContent).toContain('Code Expired');
    const expiredBanner = container.querySelector('[data-testid="placard-expired-banner"]');
    expect(expiredBanner).not.toBeNull();
    expect(expiredBanner?.textContent).toContain('Walk-in check-in passcode has expired');
    expect(container.querySelector('[data-testid="print-placard-pdf-btn"]')?.getAttribute('data-disabled')).toBe('true');
    expect(container.querySelector('[data-testid="copy-placard-join-link-btn"]')?.getAttribute('data-disabled')).toBe('true');
  });

  test('3.6 WaitingAreaTvSettingsCard agrees with OperationsUtilitiesSection on workspaceProfile/license fallback slugs', async () => {
    (globalThis as any).__mockClinicContext = {
      facilityName: 'Parity Clinic',
      letterhead: { header: 'Parity Clinic', subHeader: '', address: '', contact: '', footer: '' },
      settings: null,
      license: {
        clinicId: 'c-1',
        tenantSlug: 'parity-org',
        facilitySlug: 'north-wing',
      },
      workspaceProfile: {
        tenantSlug: 'parity-org',
      },
      loading: false,
      refresh: async () => {},
    };

    await React.act(async () => {
      root.render(
        React.createElement(WaitingAreaTvSettingsCard, {
          settings: {
            id: 'set-parity',
            tenantId: '476a9086-c0eb-4aef-8ec6-49bb1cfd17c6',
            clinicId: 'c-1',
            clinicName: 'Parity Clinic',
            operatingHours: '08:00-17:00',
            defaultSlotDurationMinutes: 15,
            queuePrefix: 'A',
            invoicePrefix: 'INV',
            defaultConsultationFee: 500,
            vatRate: 0,
          },
        })
      );
      await flush(15);
    });

    expect(container.textContent).toContain('/queue-display/parity-org/north-wing');
    expect(container.textContent).not.toContain(':3000');
  });
});

// =============================================================================
// 4. ShareImport.screen.tsx: 6-Char Code vs QR Token Routing & returnTo: 'Tools'
// =============================================================================
describe('4. ShareImport Screen Handoff Routing & Return Navigation', () => {
  let doc: any;
  let container: any;
  let root: any;
  const origRedeem = clinicService.redeemShareToken;
  const origStatus = clinicService.getShareImportStatus;
  const origWindow = (globalThis as any).window;
  const origDocument = (globalThis as any).document;

  beforeEach(() => {
    navDispatches.length = 0;
    notifications.length = 0;
    doc = createMiniDom();
    class FakeHTMLIFrameElement {}
    const fakeWindow: any = {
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
    clinicService.redeemShareToken = origRedeem;
    clinicService.getShareImportStatus = origStatus;
    (globalThis as any).window = origWindow;
    (globalThis as any).document = origDocument;
  });

  test('4.1 resolveInitialShareImportInput routes 6-char & 8-char codes to code mode and signed QR tokens/links to token mode', () => {
    // 6-character share code
    expect(resolveInitialShareImportInput('ABC123')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: '',
      code: 'ABC1-23',
      autoVerify: false,
    });

    // 8-character share code
    expect(resolveInitialShareImportInput('WXYZ-5678')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: '',
      code: 'WXYZ-5678',
      autoVerify: false,
    });

    // Combined Clinic EZ ID + Share Code pair -> code mode + autoVerify
    expect(resolveInitialShareImportInput('CE-ABCD-1234 WXYZ-5678')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5678',
      autoVerify: true,
    });

    // Partial Clinic EZ IDs route to clinicEzId (NEVER codeInput as CEAB-CD!)
    expect(resolveInitialShareImportInput('CE-ABCD')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: 'CE-ABCD',
      code: '',
      autoVerify: false,
    });
    expect(resolveInitialShareImportInput('CEABCD')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: 'CE-ABCD',
      code: '',
      autoVerify: false,
    });
    expect(resolveInitialShareImportInput('CE-ABCD-12')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: 'CE-ABCD-12',
      code: '',
      autoVerify: false,
    });

    // Combined pair whose code contains excluded ambiguous character ('0') must NOT autoVerify
    expect(resolveInitialShareImportInput('CE-ABCD-1234 WXYZ-5608')).toEqual({
      mode: 'code',
      token: '',
      clinicEzId: 'CE-ABCD-1234',
      code: 'WXYZ-5608',
      autoVerify: false,
    });

    // Signed QR token -> token mode + autoVerify
    const signed = makeSignedToken();
    expect(resolveInitialShareImportInput(signed)).toEqual({
      mode: 'token',
      token: signed,
      clinicEzId: '',
      code: '',
      autoVerify: true,
    });

    // Clinic EZ share link -> token mode + autoVerify
    const shareLink = `https://app.clinicez.ph/share?token=${signed}`;
    expect(resolveInitialShareImportInput(shareLink)).toEqual({
      mode: 'token',
      token: shareLink,
      clinicEzId: '',
      code: '',
      autoVerify: true,
    });
  });

  test('4.2 Mounting ShareImportScreen with a 6-char code + returnTo="Tools" opens code mode, fills code input, and renders "Back to Tools"', async () => {
    const redeemCalls: any[] = [];
    clinicService.redeemShareToken = (async (req: any) => {
      redeemCalls.push(req);
      return [{ correlationId: 'c-1', status: 'Pending' }, null];
    }) as any;

    await React.act(async () => {
      root.render(
        React.createElement(ShareImportScreen, {
          route: {
            params: {
              initialToken: 'ABC123',
              returnTo: 'Tools',
            },
          },
        })
      );
      await flush(15);
    });

    // Should be in code mode (code input mounted, token input absent) and NOT auto-fire API
    expect(container.querySelector('[data-testid="share-token-input"]')).toBeNull();
    const codeInput = container.querySelector('[data-testid="share-one-time-code-input"]');
    expect(codeInput).not.toBeNull();
    expect(codeInput?.value).toBe('ABC1-23');
    expect(redeemCalls.length).toBe(0);

    // Header back button reads "Back to Tools" and navigates cleanly to Tools (operations / share-import)
    const backBtn = container.querySelector('[data-testid="header-action-back-to-tools"]');
    expect(backBtn).not.toBeNull();
    expect(backBtn?.textContent).toBe('Back to Tools');

    await React.act(async () => {
      backBtn._onPress?.();
    });

    expect(navDispatches).toContainEqual({
      type: 'NAVIGATE',
      payload: {
        name: 'Tools',
        params: { tab: 'operations', tool: 'share-import' },
      },
    });
  });

  test('4.3 Mounting ShareImportScreen with a signed QR token (default returnTo) stays in token mode, auto-verifies, and renders "Back to Patients"', async () => {
    const signed = makeSignedToken();
    const redeemCalls: any[] = [];
    clinicService.redeemShareToken = (async (req: any) => {
      redeemCalls.push(req);
      return [{ correlationId: 'corr-qr-handoff', status: 'Pending' }, null];
    }) as any;
    clinicService.getShareImportStatus = (async () => [
      {
        correlationId: 'corr-qr-handoff',
        status: 'Imported',
        patientId: 'pat-101',
        patientName: 'Ana Cruz',
        clinicEzId: 'CE-1111-2222',
        itemsImported: 3,
        scopes: ['Demographics'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ]) as any;

    await React.act(async () => {
      root.render(
        React.createElement(ShareImportScreen, {
          route: {
            params: {
              initialToken: signed,
            },
          },
        })
      );
      await flush(30);
    });

    expect(redeemCalls).toEqual([
      {
        shareToken: signed,
        purpose: 'Consultation',
        addToQueue: false,
      },
    ]);

    const backBtn = container.querySelector('[data-testid="header-action-back-to-patients"]');
    expect(backBtn).not.toBeNull();
    expect(backBtn?.textContent).toBe('Back to Patients');

    await React.act(async () => {
      backBtn._onPress?.();
    });

    expect(navDispatches).toContainEqual({
      type: 'NAVIGATE',
      payload: {
        name: 'Patients',
        params: undefined,
      },
    });
  });

  test('4.4 Repeat handoff of the same initialToken works after reset() without re-triggering on reset itself', async () => {
    const signed = makeSignedToken();
    const redeemCalls: any[] = [];
    clinicService.redeemShareToken = (async (req: any) => {
      redeemCalls.push(req);
      return [{ correlationId: `corr-${redeemCalls.length}`, status: 'Pending' }, null];
    }) as any;
    clinicService.getShareImportStatus = (async (corrId: string) => [
      {
        correlationId: corrId,
        status: 'Imported',
        patientId: 'pat-repeat',
        patientName: 'Repeat Patient',
        clinicEzId: 'CE-ABCD-2345',
        itemsImported: 2,
        scopes: ['Demographics'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ]) as any;

    const firstRoute = { params: { initialToken: signed, returnTo: 'Tools' as const } };
    await React.act(async () => {
      root.render(React.createElement(ShareImportScreen, { route: firstRoute }));
      await flush(30);
    });
    expect(redeemCalls.length).toBe(1);

    // Click "Scan Another" (calls reset()) -> clears lastAppliedInitialRef WITHOUT re-firing on same route.params
    const resetBtn = container.querySelector('[data-testid="import-another-btn"]');
    expect(resetBtn).not.toBeNull();
    await React.act(async () => {
      resetBtn._onPress?.();
      await flush(30);
    });
    expect(redeemCalls.length).toBe(1);
    expect(container.querySelector('[data-testid="share-token-input"]')?.value).toBe('');

    // Re-navigate from Tools with a new route.params object carrying the SAME token -> verifies again!
    const secondRoute = { params: { initialToken: signed, returnTo: 'Tools' as const } };
    await React.act(async () => {
      root.render(React.createElement(ShareImportScreen, { route: secondRoute }));
      await flush(30);
    });
    expect(redeemCalls.length).toBe(2);
  });

  test('4.5 Ambiguous share code characters (0, O, 1, I, L) warn inline and block auto-submit before burning rate-limit slots', async () => {
    const redeemCalls: any[] = [];
    clinicService.redeemShareToken = (async (req: any) => {
      redeemCalls.push(req);
      return [{ correlationId: 'corr-valid', status: 'Pending' }, null];
    }) as any;
    clinicService.getShareImportStatus = (async () => [
      {
        correlationId: 'corr-valid',
        status: 'Imported',
        patientId: 'pat-ok',
        patientName: 'Clean Code Patient',
        clinicEzId: 'CE-ABCD-2345',
        itemsImported: 1,
        scopes: ['Demographics'],
        expiresAtUtc: '2026-12-31T00:00:00Z',
      },
      null,
    ]) as any;

    await React.act(async () => {
      root.render(
        React.createElement(ShareImportScreen, {
          route: { params: { initialToken: 'CE-ABCD-2345' } },
        })
      );
      await flush(15);
    });

    const codeInput = container.querySelector('[data-testid="share-one-time-code-input"]');
    expect(codeInput).not.toBeNull();

    // Typing an 8-char code containing '0' and 'L' must NOT auto-submit and must warn staff
    await React.act(async () => {
      codeInput._onChangeText?.('WXY0567L');
      await flush(25);
    });
    expect(redeemCalls.length).toBe(0);
    expect(container.textContent).toContain('0, O, 1, I, L');

    // Correcting to valid alphabet characters auto-submits immediately
    await React.act(async () => {
      codeInput._onChangeText?.('WXYZ5678');
      await flush(25);
    });
    expect(redeemCalls.length).toBe(1);
    expect(redeemCalls[0].code).toBe('WXYZ-5678');
  });
});

// =============================================================================
// 5. Client QR Generator ISO/IEC 18004 Verification (V4–V10, UTF-8 & Zero Truncation)
// =============================================================================
describe('5. Client QR Generator ISO/IEC 18004 Independent Decoder & RS Verification', () => {
  // Independent GF(256) arithmetic (primitive poly 0x11d) for Reed-Solomon syndrome verification
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

  const VERSION_SPECS: Record<
    number,
    {
      blocks1: number;
      data1: number;
      blocks2: number;
      data2: number;
      ec: number;
      align: number[];
      byteCountBits: 8 | 16;
      expectedVersionBits?: number;
    }
  > = {
    4: { blocks1: 1, data1: 80, blocks2: 0, data2: 0, ec: 20, align: [6, 26], byteCountBits: 8 },
    5: { blocks1: 1, data1: 108, blocks2: 0, data2: 0, ec: 26, align: [6, 30], byteCountBits: 8 },
    6: { blocks1: 2, data1: 68, blocks2: 0, data2: 0, ec: 18, align: [6, 34], byteCountBits: 8 },
    7: { blocks1: 2, data1: 78, blocks2: 0, data2: 0, ec: 20, align: [6, 22, 38], byteCountBits: 8, expectedVersionBits: 0x07c94 },
    8: { blocks1: 2, data1: 97, blocks2: 0, data2: 0, ec: 24, align: [6, 24, 42], byteCountBits: 8, expectedVersionBits: 0x085bc },
    9: { blocks1: 2, data1: 116, blocks2: 0, data2: 0, ec: 30, align: [6, 26, 46], byteCountBits: 8, expectedVersionBits: 0x09a99 },
    10: { blocks1: 2, data1: 68, blocks2: 2, data2: 69, ec: 18, align: [6, 28, 50], byteCountBits: 16, expectedVersionBits: 0x0a4d3 },
  };

  function decodeAndVerifyQrMatrix(matrix: { size: number; modules: boolean[][] }) {
    const { size, modules } = matrix;
    const version = (size - 17) / 4;
    const spec = VERSION_SPECS[version];
    expect(spec).toBeDefined();

    // 1. Verify dark module & format bits (0x77c4 = ECC L + Mask 0)
    expect(modules[size - 8][8]).toBe(true);
    const tlCoords: [number, number][] = [
      [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
      [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
    ];
    let fmtA = 0;
    let fmtB = 0;
    for (let i = 0; i < 15; i++) {
      const [tr, tc] = tlCoords[i];
      if (modules[tr][tc]) fmtA |= 1 << i;
      const bBit = i < 8 ? modules[8][size - 1 - i] : modules[size - 15 + i][8];
      if (bBit) fmtB |= 1 << i;
    }
    expect(fmtA).toBe(0x77c4);
    expect(fmtB).toBe(0x77c4);

    // 2. Verify alignment patterns & mark function map
    const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
    const markFinder = (sr: number, sc: number) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const nr = sr + r;
          const nc = sc + c;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) isFunc[nr][nc] = true;
        }
      }
    };
    markFinder(0, 0);
    markFinder(0, size - 7);
    markFinder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) {
      isFunc[6][i] = true;
      isFunc[i][6] = true;
      expect(modules[6][i]).toBe(i % 2 === 0);
      expect(modules[i][6]).toBe(i % 2 === 0);
    }
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            isFunc[ar + dr][ac + dc] = true;
            expect(modules[ar + dr][ac + dc]).toBe(Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }
    isFunc[size - 8][8] = true;
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        isFunc[8][i] = true;
        isFunc[i][8] = true;
      }
    }
    for (let i = 0; i < 8; i++) isFunc[8][size - 1 - i] = true;
    for (let i = 0; i < 7; i++) isFunc[size - 1 - i][8] = true;

    // 3. Verify Version Information bits for V7+
    if (version >= 7) {
      let verTopRight = 0;
      let verBottomLeft = 0;
      for (let i = 0; i < 18; i++) {
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        isFunc[a][b] = true;
        isFunc[b][a] = true;
        if (modules[a][b]) verTopRight |= 1 << i;
        if (modules[b][a]) verBottomLeft |= 1 << i;
      }
      expect(verTopRight).toBe(spec.expectedVersionBits!);
      expect(verBottomLeft).toBe(spec.expectedVersionBits!);
    }

    // 4. Read unmasked zigzag bitstream
    const totalCodewords =
      spec.blocks1 * (spec.data1 + spec.ec) + spec.blocks2 * (spec.data2 + spec.ec);
    const allCodewords = new Uint8Array(totalCodewords);
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? size - 1 - vert : vert;
        for (let dc = 0; dc < 2; dc++) {
          const c = right - dc;
          if (!isFunc[r][c]) {
            if (bitIdx < totalCodewords * 8) {
              const unmasked = modules[r][c] !== ((r + c) % 2 === 0);
              if (unmasked) {
                allCodewords[bitIdx >> 3] |= 1 << (7 - (bitIdx & 7));
              }
              bitIdx++;
            }
          }
        }
      }
      upward = !upward;
    }
    expect(bitIdx).toBe(totalCodewords * 8);

    // 5. De-interleave RS blocks and verify EVERY Reed-Solomon syndrome === 0
    const blockLens: number[] = [
      ...Array(spec.blocks1).fill(spec.data1),
      ...Array(spec.blocks2).fill(spec.data2),
    ];
    const dataBlocks = blockLens.map((len) => new Uint8Array(len));
    const ecBlocks = blockLens.map(() => new Uint8Array(spec.ec));
    let cursor = 0;
    const maxDataLen = Math.max(...blockLens);
    for (let col = 0; col < maxDataLen; col++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (col < dataBlocks[b].length) dataBlocks[b][col] = allCodewords[cursor++];
      }
    }
    for (let col = 0; col < spec.ec; col++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        ecBlocks[b][col] = allCodewords[cursor++];
      }
    }
    expect(cursor).toBe(totalCodewords);

    for (let b = 0; b < dataBlocks.length; b++) {
      const fullBlock = new Uint8Array(dataBlocks[b].length + ecBlocks[b].length);
      fullBlock.set(dataBlocks[b], 0);
      fullBlock.set(ecBlocks[b], dataBlocks[b].length);
      // Evaluate codeword polynomial at roots alpha^0 .. alpha^{ec-1}; valid RS codeword has all-zero syndromes
      for (let rootIdx = 0; rootIdx < spec.ec; rootIdx++) {
        const x = EXP[rootIdx];
        let evalVal = 0;
        for (let i = 0; i < fullBlock.length; i++) {
          evalVal = mul(evalVal, x) ^ fullBlock[i];
        }
        expect(evalVal).toBe(0);
      }
    }

    // 6. Reassemble Byte-mode UTF-8 payload
    const totalData = blockLens.reduce((acc, n) => acc + n, 0);
    const dataStream = new Uint8Array(totalData);
    let pos = 0;
    for (const blk of dataBlocks) {
      dataStream.set(blk, pos);
      pos += blk.length;
    }

    const readBits = (offsetBits: number, len: number) => {
      let val = 0;
      for (let i = 0; i < len; i++) {
        const bi = offsetBits + i;
        const bit = (dataStream[bi >> 3] >> (7 - (bi & 7))) & 1;
        val = (val << 1) | bit;
      }
      return val;
    };

    expect(readBits(0, 4)).toBe(0b0100); // Byte mode
    const payloadLen = readBits(4, spec.byteCountBits);
    const payloadBytes = new Uint8Array(payloadLen);
    let payloadBitOffset = 4 + spec.byteCountBits;
    for (let i = 0; i < payloadLen; i++) {
      payloadBytes[i] = readBits(payloadBitOffset, 8);
      payloadBitOffset += 8;
    }
    return { version, decodedText: new TextDecoder().decode(payloadBytes) };
  }

  test('5.1 Encodes short, long (>106B), boundary-length, and multi-byte UTF-8 clinic URLs across V4–V10 with zero truncation and zero RS syndrome errors', () => {
    const makeAsciiUrl = (targetBytes: number) => {
      const prefix = 'https://portal.custom-clinic.ph/join/acme/main?ref=';
      return prefix + 'X'.repeat(Math.max(0, targetBytes - prefix.length));
    };

    const cases: Array<{ label: string; url: string; expectedVersion: number }> = [
      { label: 'V4-L short', url: 'https://portal.clinicez.ph/join?code=45F9-LF9ZS5LT', expectedVersion: 4 },
      { label: 'V4-L max (78B)', url: makeAsciiUrl(78), expectedVersion: 4 },
      { label: 'V5-L min (79B)', url: makeAsciiUrl(79), expectedVersion: 5 },
      { label: 'V5-L max (106B)', url: makeAsciiUrl(106), expectedVersion: 5 },
      { label: 'V6-L min (107B, >106B zero truncation)', url: makeAsciiUrl(107), expectedVersion: 6 },
      { label: 'V6-L max (134B)', url: makeAsciiUrl(134), expectedVersion: 6 },
      { label: 'V7-L min (135B, version info + 6 align)', url: makeAsciiUrl(135), expectedVersion: 7 },
      { label: 'V7-L max (154B)', url: makeAsciiUrl(154), expectedVersion: 7 },
      { label: 'V8-L min (155B)', url: makeAsciiUrl(155), expectedVersion: 8 },
      { label: 'V8-L max (192B)', url: makeAsciiUrl(192), expectedVersion: 8 },
      { label: 'V9-L min (193B)', url: makeAsciiUrl(193), expectedVersion: 9 },
      { label: 'V9-L max (230B)', url: makeAsciiUrl(230), expectedVersion: 9 },
      { label: 'V10-L min (231B, 4 mixed RS blocks + 16-bit len)', url: makeAsciiUrl(231), expectedVersion: 10 },
      { label: 'V10-L max (271B)', url: makeAsciiUrl(271), expectedVersion: 10 },
      {
        label: 'Multi-byte UTF-8 (<=50 UTF-16 chars, 82 UTF-8 bytes -> selects V5 via UTF-8 byte length)',
        url: 'https://c.ph/' + 'ñ'.repeat(35), // 48 UTF-16 code units (<=50), 13 + 70 = 83 UTF-8 bytes (>78 -> V5!)
        expectedVersion: 5,
      },
    ];

    for (const tc of cases) {
      const matrix = generateQrMatrix(tc.url);
      const decoded = decodeAndVerifyQrMatrix(matrix);
      expect(decoded.version).toBe(tc.expectedVersion);
      expect(decoded.decodedText).toBe(tc.url);
    }
  });
});
