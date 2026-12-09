// token-guard:ignore-file
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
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

const fakeWindow: any = {
  document: fakeDoc,
  location: { href: 'http://localhost:8081/patients', pathname: '/patients', search: '', hash: '', origin: 'http://localhost:8081' },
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
(globalThis as any).HTMLElement = fakeWindow.HTMLElement;
(globalThis as any).Element = fakeWindow.Element;
(globalThis as any).Node = fakeWindow.Node;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).navigator = fakeWindow.navigator;

const RNComp = (name: string) =>
  React.forwardRef(
    ({ children, testID, onPress, onChangeText, visible, ...rest }: any, ref: any) => {
      if (name === 'Modal' && visible === false) return null;
      return React.createElement(
        'div',
        {
          ref,
          'data-rn': name,
          'data-testid': testID,
          'data-disabled': rest.disabled ? 'true' : undefined,
          'data-accessibility-busy': rest.accessibilityState?.busy ? 'true' : undefined,
          'data-accessibility-disabled': rest.accessibilityState?.disabled ? 'true' : undefined,
          'data-value': rest.value,
          onClick: rest.disabled ? undefined : onPress,
          onChange: onChangeText ? (e: any) => onChangeText(e?.target?.value ?? e) : undefined,
        },
        children,
      );
    },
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
  useWindowDimensions: () => ({ width: 1200, height: 851 }),
  Dimensions: { get: () => ({ width: 1200, height: 851 }), addEventListener: () => ({ remove: () => {} }) },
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

mock.module('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true }));
mock.module('../constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));
mock.module('@constants/fonts', () => ({ applyFontFamily: (s: any) => s, fontAssets: {} }));

const { VerifyPendingPatientModal } = await import('../components/patient/PatientLifecycleModals');
const { clinicService } = await import('../services/clinicService');

function findByTestId(node: any, testId: string): any {
  if (!node) return null;
  if (node.getAttribute?.('data-testid') === testId) return node;
  for (const child of node.childNodes ?? []) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }
  return null;
}

function findAllByRn(node: any, rnName: string): any[] {
  const results: any[] = [];
  if (!node) return results;
  if (node.getAttribute?.('data-rn') === rnName) results.push(node);
  for (const child of node.childNodes ?? []) {
    results.push(...findAllByRn(child, rnName));
  }
  return results;
}

function getAllPropCalls(node: any): any[] {
  const list: any[] = [];
  if (!node) return list;
  const reactKey = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
  if (reactKey) list.push({ node, props: node[reactKey] });
  for (const child of node.childNodes ?? []) {
    list.push(...getAllPropCalls(child));
  }
  return list;
}

function clickNode(node: any) {
  const reactKey = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
  const props = reactKey ? node[reactKey] : null;
  if (!props?.onClick) return false;
  props.onClick({ preventDefault: () => {}, stopPropagation: () => {} });
  return true;
}

function changeInputValue(container: any, value: string) {
  const entries = getAllPropCalls(container);
  for (const { props } of entries) {
    if (typeof props?.onChange === 'function' && props?.['data-rn'] === 'TextInput') {
      props.onChange({ target: { value } });
      return true;
    }
  }
  return false;
}

const samplePendingPatient: any = {
  id: 'pending-pat-1',
  patientCode: 'PAT-2026-00999',
  fullName: 'Dela Cruz, Juan',
  verificationStatus: 'PendingVerification',
  customFields: {
    potential_duplicate_matches: [
      {
        patientId: 'existing-1',
        patientCode: 'PAT-2026-00010',
        fullName: 'Dela Cruz, Juan',
        dateOfBirth: '1990-01-15',
        score: 92,
        matchedSignals: ['Full Name + DOB'],
        consultationCount: 3,
      },
      {
        patientId: 'existing-2',
        patientCode: 'PAT-2026-00044',
        fullName: 'Dela Cruz, Juan M.',
        dateOfBirth: '1990-01-15',
        score: 76,
        matchedSignals: ['Last Name + DOB'],
        consultationCount: 1,
      },
    ],
  },
};

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('Issue #404 — VerifyPendingPatientModal isolated loading state', () => {
  let container: any;
  let root: any;
  const originalVerifyPatient = clinicService.verifyPatient;

  beforeEach(() => {
    container = fakeDoc.createElement('div');
    fakeDoc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    clinicService.verifyPatient = originalVerifyPatient;
    await act(async () => {
      root.unmount();
    });
    fakeDoc.body.childNodes.length = 0;
  });

  test('clicking Attach Visit shows spinner ONLY on the clicked Attach Visit button and disables Approve/Decline/Cancel/sibling Attach buttons', async () => {
    const deferred = createDeferred<[any, any]>();
    const verifyCalls: any[] = [];
    clinicService.verifyPatient = (async (...args: any[]) => {
      verifyCalls.push(args);
      return deferred.promise;
    }) as any;

    const onClose = mock(() => {});
    const onResolved = mock(() => {});

    await act(async () => {
      root.render(
        <VerifyPendingPatientModal
          visible
          patient={samplePendingPatient}
          onClose={onClose}
          onResolved={onResolved}
        />,
      );
    });

    const attachBtn1 = findByTestId(container, 'verify-pending-attach-btn-existing-1');
    const attachBtn2 = findByTestId(container, 'verify-pending-attach-btn-existing-2');
    const approveBtn = findByTestId(container, 'verify-pending-approve-new-btn');
    const declineBtn = findByTestId(container, 'verify-pending-decline-btn');
    const cancelBtn = findByTestId(container, 'verify-pending-cancel-btn');

    expect(attachBtn1).toBeTruthy();
    expect(attachBtn2).toBeTruthy();
    expect(approveBtn).toBeTruthy();

    await act(async () => {
      clickNode(attachBtn1);
    });

    // Spinner must appear ONLY inside the clicked Attach Visit button
    expect(findAllByRn(attachBtn1, 'ActivityIndicator')).toHaveLength(1);
    expect(attachBtn1.getAttribute('data-accessibility-busy')).toBe('true');

    // Approve as New Chart, sibling Attach Visit, Decline, and Cancel must NOT show a spinner
    expect(findAllByRn(approveBtn, 'ActivityIndicator')).toHaveLength(0);
    expect(approveBtn.getAttribute('data-accessibility-busy')).toBeNull();
    expect(findAllByRn(attachBtn2, 'ActivityIndicator')).toHaveLength(0);
    expect(findAllByRn(declineBtn, 'ActivityIndicator')).toHaveLength(0);
    expect(findAllByRn(cancelBtn, 'ActivityIndicator')).toHaveLength(0);

    // All action buttons must be disabled while the request is in flight
    expect(attachBtn1.getAttribute('data-disabled')).toBe('true');
    expect(attachBtn2.getAttribute('data-disabled')).toBe('true');
    expect(approveBtn.getAttribute('data-disabled')).toBe('true');
    expect(declineBtn.getAttribute('data-disabled')).toBe('true');
    expect(cancelBtn.getAttribute('data-disabled')).toBe('true');

    // Clicking disabled sibling buttons must not fire duplicate API calls
    await act(async () => {
      clickNode(approveBtn);
      clickNode(attachBtn2);
    });
    expect(verifyCalls).toHaveLength(1);
    expect(verifyCalls[0]).toEqual(['pending-pat-1', true, undefined, 'existing-1']);

    await act(async () => {
      deferred.resolve([{ ...samplePendingPatient, verificationStatus: 'Verified' }, null]);
    });

    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('clicking Approve as New Chart shows spinner ONLY on Approve as New Chart while disabling Attach Visit and Cancel', async () => {
    const deferred = createDeferred<[any, any]>();
    clinicService.verifyPatient = (async () => deferred.promise) as any;

    await act(async () => {
      root.render(
        <VerifyPendingPatientModal
          visible
          patient={samplePendingPatient}
          onClose={() => {}}
          onResolved={() => {}}
        />,
      );
    });

    const approveBtn = findByTestId(container, 'verify-pending-approve-new-btn');
    const attachBtn1 = findByTestId(container, 'verify-pending-attach-btn-existing-1');
    const declineBtn = findByTestId(container, 'verify-pending-decline-btn');
    const cancelBtn = findByTestId(container, 'verify-pending-cancel-btn');

    await act(async () => {
      clickNode(approveBtn);
    });

    expect(findAllByRn(approveBtn, 'ActivityIndicator')).toHaveLength(1);
    expect(approveBtn.getAttribute('data-accessibility-busy')).toBe('true');
    expect(findAllByRn(attachBtn1, 'ActivityIndicator')).toHaveLength(0);
    expect(attachBtn1.getAttribute('data-disabled')).toBe('true');
    expect(declineBtn.getAttribute('data-disabled')).toBe('true');
    expect(cancelBtn.getAttribute('data-disabled')).toBe('true');

    await act(async () => {
      deferred.resolve([{ ...samplePendingPatient, verificationStatus: 'Verified' }, null]);
    });
  });

  test('clicking Confirm Decline shows spinner ONLY on Confirm Decline while disabling Attach Visit and Cancel', async () => {
    const deferred = createDeferred<[any, any]>();
    const verifyCalls: any[] = [];
    clinicService.verifyPatient = (async (...args: any[]) => {
      verifyCalls.push(args);
      return deferred.promise;
    }) as any;

    await act(async () => {
      root.render(
        <VerifyPendingPatientModal
          visible
          patient={samplePendingPatient}
          onClose={() => {}}
          onResolved={() => {}}
        />,
      );
    });

    const declineBtn = findByTestId(container, 'verify-pending-decline-btn');
    await act(async () => {
      clickNode(declineBtn);
    });

    await act(async () => {
      changeInputValue(container, 'ID mismatch at reception');
    });

    const confirmDeclineBtn = findByTestId(container, 'verify-pending-confirm-decline-btn');
    const attachBtn1 = findByTestId(container, 'verify-pending-attach-btn-existing-1');
    const cancelBtn = findByTestId(container, 'verify-pending-cancel-btn');

    await act(async () => {
      clickNode(confirmDeclineBtn);
    });

    expect(findAllByRn(confirmDeclineBtn, 'ActivityIndicator')).toHaveLength(1);
    expect(confirmDeclineBtn.getAttribute('data-accessibility-busy')).toBe('true');
    expect(findAllByRn(attachBtn1, 'ActivityIndicator')).toHaveLength(0);
    expect(attachBtn1.getAttribute('data-disabled')).toBe('true');
    expect(cancelBtn.getAttribute('data-disabled')).toBe('true');
    expect(verifyCalls).toEqual([['pending-pat-1', false, 'ID mismatch at reception']]);

    await act(async () => {
      deferred.resolve([{ ...samplePendingPatient, verificationStatus: 'Rejected' }, null]);
    });
  });
});

describe('Issue #427 — VerifyPendingPatientModal active queue ticket conflict reconciliation', () => {
  let container: any;
  let root: any;
  const originalVerifyPatient = clinicService.verifyPatient;

  beforeEach(() => {
    container = fakeDoc.createElement('div');
    fakeDoc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    clinicService.verifyPatient = originalVerifyPatient;
    await act(async () => {
      root.unmount();
    });
    fakeDoc.body.childNodes.length = 0;
  });

  test('renders inline conflict box on 409 active_queue_ticket_exists and retries with ConsolidateKeepExisting or AllowBoth', async () => {
    const verifyCalls: any[] = [];
    let callCount = 0;
    clinicService.verifyPatient = (async (...args: any[]) => {
      verifyCalls.push(args);
      callCount += 1;
      if (callCount === 1) {
        return [
          null,
          {
            status: 409,
            errorCode: 'active_queue_ticket_exists',
            message: 'Patient Dela Cruz, Juan is already checked in as Q-006 (InConsultation)',
          },
        ];
      }
      return [{ ...samplePendingPatient, id: 'existing-1', verificationStatus: 'Verified' }, null];
    }) as any;

    const onClose = mock(() => {});
    const onResolved = mock(() => {});

    await act(async () => {
      root.render(
        <VerifyPendingPatientModal
          visible
          patient={samplePendingPatient}
          onClose={onClose}
          onResolved={onResolved}
        />,
      );
    });

    const attachBtn1 = findByTestId(container, 'verify-pending-attach-btn-existing-1');
    await act(async () => {
      clickNode(attachBtn1);
    });

    expect(verifyCalls).toEqual([['pending-pat-1', true, undefined, 'existing-1']]);
    expect(onResolved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const conflictBox = findByTestId(container, 'verify-pending-queue-conflict-box');
    const consolidateBtn = findByTestId(container, 'verify-pending-consolidate-btn');
    const allowBothBtn = findByTestId(container, 'verify-pending-allow-both-btn');
    expect(conflictBox).toBeTruthy();
    expect(consolidateBtn).toBeTruthy();
    expect(allowBothBtn).toBeTruthy();

    await act(async () => {
      clickNode(consolidateBtn);
    });

    expect(verifyCalls[1]).toEqual([
      'pending-pat-1',
      true,
      undefined,
      'existing-1',
      'ConsolidateKeepExisting',
    ]);
    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Re-trigger conflict and verify AllowBoth path
    callCount = 0;
    verifyCalls.length = 0;
    await act(async () => {
      root.render(
        <VerifyPendingPatientModal
          visible
          patient={{ ...samplePendingPatient, id: 'pending-pat-2' }}
          onClose={onClose}
          onResolved={onResolved}
        />,
      );
    });

    await act(async () => {
      clickNode(findByTestId(container, 'verify-pending-attach-btn-existing-1'));
    });
    await act(async () => {
      clickNode(findByTestId(container, 'verify-pending-allow-both-btn'));
    });

    expect(verifyCalls[1]).toEqual([
      'pending-pat-2',
      true,
      undefined,
      'existing-1',
      'AllowBoth',
    ]);
    expect(onResolved).toHaveBeenCalledTimes(2);
  });
});
