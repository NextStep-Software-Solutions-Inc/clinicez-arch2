// token-guard:ignore-file
import { describe, expect, test, beforeEach, afterEach, afterAll, mock } from 'bun:test';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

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
    nodeValue: '',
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
    dispatchEvent(evt: any) {
      const eventObj = {
        ...evt,
        target: evt?.target ?? node,
        currentTarget: node,
        stopPropagation: () => {},
        preventDefault: () => {},
      };
      const set = listeners.get(evt?.type);
      if (set) {
        for (const fn of Array.from(set)) fn(eventObj);
      }
      if (evt?.bubbles !== false && node.parentNode) {
        node.parentNode.dispatchEvent({ ...eventObj, currentTarget: node.parentNode });
      } else if (evt?.bubbles !== false && node.ownerDocument && node.parentNode === null) {
        node.ownerDocument.dispatchEvent(eventObj);
      }
      return true;
    },
    focus() {},
    blur() {},
    select() {},
    contains(other: any) {
      if (other === node) return true;
      return children.some((c) => c.contains?.(other));
    },
    querySelectorAll(selector: string): any[] {
      const out: any[] = [];
      const testAttrMatch = selector.match(/^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
      const walk = (n: any) => {
        for (const c of n.childNodes || []) {
          if (testAttrMatch) {
            if (c.getAttribute?.(testAttrMatch[1]) === testAttrMatch[2]) out.push(c);
          } else if (c.tagName === selector.toUpperCase()) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(node);
      return out;
    },
    querySelector(selector: string): any | null {
      return node.querySelectorAll(selector)[0] ?? null;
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

let clipboardText = '';
const winObj: any = {
  document: fakeDoc,
  location: { href: 'http://localhost:8081/tools?tab=yakap', origin: 'http://localhost:8081' },
  addEventListener: () => {},
  removeEventListener: () => {},
  open: () => null,
  HTMLIFrameElement: function HTMLIFrameElement() {},
};
fakeDoc.defaultView = winObj;
(globalThis as any).document = fakeDoc;
(globalThis as any).window = winObj;
(globalThis as any).navigator = {
  clipboard: {
    writeText: async (txt: string) => {
      clipboardText = txt;
    },
  },
};

const createMockComponent = (name: string) => {
  const Comp = ({ children, testID, accessibilityLabel, ...rest }: any) =>
    React.createElement(
      'div',
      {
        'data-component': name,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        ...rest,
      },
      children,
    );
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s },
  View: createMockComponent('View'),
  Pressable: ({ children, onPress, disabled, testID, accessibilityLabel, accessibilityRole }: any) =>
    React.createElement(
      'button',
      {
        type: 'button',
        disabled: Boolean(disabled),
        'aria-disabled': disabled ? 'true' : undefined,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        role: accessibilityRole || 'button',
        onClick: disabled ? undefined : onPress,
      },
      children,
    ),
  ScrollView: createMockComponent('ScrollView'),
  TextInput: ({ value, onChangeText, onSubmitEditing, placeholder, testID, editable }: any) =>
    React.createElement('input', {
      value: value ?? '',
      placeholder: placeholder ?? '',
      disabled: editable === false,
      'data-testid': testID,
      ref: (el: any) => {
        if (el) {
          el.__onChangeText = onChangeText;
          el.__onSubmitEditing = onSubmitEditing;
        }
      },
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  Text: createMockComponent('Text'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: ({ visible, children }: any) => (visible ? React.createElement('div', null, children) : null),
  Image: createMockComponent('Image'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  Switch: createMockComponent('Switch'),
  RefreshControl: createMockComponent('RefreshControl'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  processColor: (c: any) => c,
  PanResponder: { create: () => ({ panHandlers: {} }) },
  UIManager: {},
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => {} };
    }
    removeAllListeners() {}
  },
  DeviceEventEmitter: { addListener: () => ({ remove: () => {} }) },
  Alert: { alert: () => {} },
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) {
        this.val = val;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    sequence: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    View: createMockComponent('Animated.View'),
  },
}));

mock.module('expo-clipboard', () => ({
  setStringAsync: async (txt: string) => {
    clipboardText = txt;
  },
}));
mock.module('@expo-google-fonts/geist', () => ({ useFonts: () => [true] }));
mock.module('@expo-google-fonts/geist-mono', () => ({ useFonts: () => [true] }));
mock.module('expo-crypto', () => ({
  randomUUID: () => 'mock-uuid-' + Math.random().toString(36).substring(2, 9),
}));
mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Path: 'Path',
  Circle: 'Circle',
  Rect: 'Rect',
  Line: 'Line',
  default: 'Svg',
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  Polyline: 'Polyline',
}));
mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));
mock.module('../utils/useBreakpoint', () => ({
  useBreakpoint: () => ({ isCompact: false, isDesktop: true, width: 1280 }),
}));

const { clinicService } = await import('../services/clinicService');
const { notify } = await import('../utils/feedback');
const { validatePhilHealthPinMod11 } = await import('../components/ui/PhilHealthPinInput');
const { default: PhilHealthYakapToolsSection, validateMasterlistDateRange } = await import(
  '../components/tools/PhilHealthYakapToolsSection'
);

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function withMountedDom(
  element: React.ReactElement,
  run: (ctx: { container: any; rerender: (el: React.ReactElement) => Promise<void> }) => Promise<void>,
) {
  const container = fakeDoc.createElement('div');
  fakeDoc.body.appendChild(container);
  const root = createRoot(container);
  const rerender = async (nextEl: React.ReactElement) => {
    await React.act(async () => {
      root.render(nextEl);
      await flushMicrotasks();
    });
  };
  try {
    await React.act(async () => {
      root.render(element);
      await flushMicrotasks();
    });
    await run({ container, rerender });
  } finally {
    await React.act(async () => {
      root.unmount();
      await flushMicrotasks(2);
    });
    container.parentNode?.removeChild(container);
  }
}

function collectText(node: any): string {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  const children = node.childNodes || [];
  if (children.length === 0) return node.textContent || '';
  return children.map(collectText).join('');
}

function clickNode(node: any) {
  if (!node) throw new Error('Expected interactive node to exist');
  node.dispatchEvent({ type: 'click', bubbles: true, cancelable: true });
}

function isBtnDisabled(el: any): boolean {
  return Boolean(
    el &&
      (el.disabled ||
        el.getAttribute?.('disabled') !== null ||
        el.getAttribute?.('aria-disabled') === 'true'),
  );
}

describe('Stream C — PhilHealth Yakap Tools Overhaul', () => {
  const originals: Record<string, any> = {};
  const previousClinicCtx = (globalThis as any).__mockClinicContext;
  const previousAuthCtx = (globalThis as any).__mockAuthContext;
  const origNotifySuccess = notify.success;
  const origNotifyError = notify.error;
  const origNotifyInfo = notify.info;

  let successToasts: string[] = [];
  let errorToasts: string[] = [];
  let infoToasts: string[] = [];

  function saveOriginal(key: keyof typeof clinicService) {
    if (!(key in originals)) {
      originals[key] = (clinicService as any)[key];
    }
  }

  beforeEach(() => {
    clipboardText = '';
    successToasts = [];
    errorToasts = [];
    infoToasts = [];

    notify.success = (msg: string) => {
      successToasts.push(msg);
    };
    notify.error = (msg: string) => {
      errorToasts.push(msg);
    };
    notify.info = (msg: string) => {
      infoToasts.push(msg);
    };

    (globalThis as any).__mockClinicContext = {
      facilityName: 'NextStep Primary Care',
      accreditationNumber: 'P10038831',
      settings: { isPhilHealthConfigured: true },
    };
    delete (globalThis as any).__mockAuthContext;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(originals)) {
      (clinicService as any)[k] = v;
    }
    for (const k of Object.keys(originals)) {
      delete originals[k];
    }
    notify.success = origNotifySuccess;
    notify.error = origNotifyError;
    notify.info = origNotifyInfo;
  });

  afterAll(() => {
    if (previousClinicCtx !== undefined) {
      (globalThis as any).__mockClinicContext = previousClinicCtx;
    } else {
      delete (globalThis as any).__mockClinicContext;
    }
    if (previousAuthCtx !== undefined) {
      (globalThis as any).__mockAuthContext = previousAuthCtx;
    } else {
      delete (globalThis as any).__mockAuthContext;
    }
  });

  test('1. P0-2 PIN Checker passes { checkUniqueness: false } and distinguishes all 4 PinValidationResult states + copies PIN', async () => {
    saveOriginal('validatePhilHealthPin');
    saveOriginal('getGamotFormulary');

    let formularyCalls = 0;
    clinicService.getGamotFormulary = async () => {
      formularyCalls += 1;
      return [[], null];
    };

    const calls: Array<{
      pin: string;
      excludePatientId?: string;
      options?: { checkUniqueness?: boolean };
    }> = [];

    let mode: 'verified' | 'server_error' | 'network_error' | 'conflict' | 'invalid' = 'verified';

    clinicService.validatePhilHealthPin = async (
      pin: string,
      excludePatientId?: string,
      options?: { checkUniqueness?: boolean },
    ) => {
      calls.push({ pin, excludePatientId, options });
      if (mode === 'verified') {
        return [
          {
            isValid: true,
            formattedPin: '12-345678901-8',
            isSequenceValid: true,
            isPhilHealthVerified: true,
            isServerError: false,
            memberName: 'DELA CRUZ, JUAN',
          },
          null,
        ];
      }
      if (mode === 'server_error') {
        return [
          {
            isValid: false,
            formattedPin: '12-345678901-8',
            isSequenceValid: true,
            isPhilHealthVerified: false,
            isServerError: true,
            failureReason: 'PhilHealth registry timed out.',
          },
          null,
        ];
      }
      if (mode === 'network_error') {
        return [null, { message: 'Network unavailable', status: 0 } as any];
      }
      if (mode === 'conflict') {
        return [
          {
            isValid: false,
            formattedPin: '12-345678901-8',
            isSequenceValid: true,
            isPhilHealthVerified: false,
            isServerError: false,
            isUniqueInClinic: false,
            conflictingPatientName: 'Juan Dela Cruz',
            conflictingPatientCode: 'PAT-0012',
          },
          null,
        ];
      }
      return [
        {
          isValid: false,
          formattedPin: '12-345678901-9',
          isSequenceValid: false,
          isPhilHealthVerified: false,
          isServerError: false,
          failureReason: 'Invalid check digit on the 12-digit PIN.',
        },
        null,
      ];
    };

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        // Lazy-load formulary guard: MUST NOT load formulary on pin-checker
        expect(formularyCalls).toBe(0);

        const pinWrap = () => container.querySelector('[data-testid="yakap-pin-checker-input"]');
        const pinInput = () => pinWrap()?.querySelector('input');
        const verifyBtn = () => container.querySelector('[data-testid="yakap-verify-pin-btn"]');
        const resultBox = () => container.querySelector('[data-testid="yakap-pin-check-result"]');

        expect(isBtnDisabled(verifyBtn())).toBe(true);

        // State 1: Verified in PhilHealth Registry + Copy PIN
        await React.act(async () => {
          pinInput().__onChangeText('123456789018');
          await flushMicrotasks();
        });
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });

        expect(calls[0]).toEqual({
          pin: '12-345678901-8',
          excludePatientId: undefined,
          options: { checkUniqueness: false },
        });
        expect(collectText(resultBox())).toContain('Verified in PhilHealth Registry');
        expect(collectText(resultBox())).toContain('DELA CRUZ, JUAN');
        expect(collectText(resultBox())).toContain('12-345678901-8');

        const copyBtn = container.querySelector('[data-testid="yakap-pin-copy-btn"]');
        expect(copyBtn).not.toBeNull();
        await React.act(async () => {
          clickNode(copyBtn);
          await flushMicrotasks();
        });
        expect(clipboardText).toBe('12-345678901-8');
        expect(successToasts.some((m) => m.includes('copied'))).toBe(true);

        // State 2a: Server Error (isServerError: true) -> Amber warning, NEVER green verified
        mode = 'server_error';
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Valid Format — Registry Unreachable');
        expect(collectText(resultBox())).toContain(
          'Format valid (12-digit check passed), but live PhilHealth registry verification could not run right now.',
        );
        expect(collectText(resultBox())).not.toContain('Verified in PhilHealth Registry');

        // State 2b: Network error fallback with valid Mod-11 -> Amber warning, NEVER green verified
        mode = 'network_error';
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Valid Format — Registry Unreachable');
        expect(collectText(resultBox())).toContain(
          'Format valid (12-digit check passed), but live PhilHealth registry verification could not run right now.',
        );
        expect(collectText(resultBox())).not.toContain('Verified in PhilHealth Registry');

        // State 3: Existing Clinic Patient Match -> Informational note, NOT red Invalid PIN
        mode = 'conflict';
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Existing Clinic Patient');
        expect(collectText(resultBox())).toContain('Juan Dela Cruz (PAT-0012)');
        expect(collectText(resultBox())).not.toContain('Invalid PIN');

        // State 4: Invalid PIN / check digit mismatch
        mode = 'invalid';
        await React.act(async () => {
          pinInput().__onChangeText('123456789019');
          await flushMicrotasks();
        });
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Invalid PIN');
        expect(collectText(resultBox())).toContain('Invalid check digit on the 12-digit PIN.');
      },
    );
  });

  test('2. P0-3 Masterlist sync handles HTTP 200 { success: false } as error (never green Synced) and enforces 7-day date range', async () => {
    saveOriginal('getYakapSubmissionsSummary');
    saveOriginal('getYakapSubmissions');
    saveOriginal('syncYakapMasterlist');

    clinicService.getYakapSubmissionsSummary = async () => [
      {
        branchId: 'b-1',
        accreditationNo: 'P10038831',
        empaneledCount: 15,
        selectedCount: 12,
        acceptedUploadsCount: 9,
        pendingPollingCount: 2,
        rejectedOrFailedCount: 1,
        submissionsByType: {},
        lastMasterlistSyncAtUtc: '2026-11-28T08:00:00Z',
        masterlistTotalCount: 15,
      },
      null,
    ];
    clinicService.getYakapSubmissions = async () => [[], null];

    let syncReturnSuccess = false;
    clinicService.syncYakapMasterlist = async () => [
      syncReturnSuccess
        ? {
            success: true,
            recordsAdded: 3,
            recordsUpdated: 5,
            totalActiveCount: 20,
            syncedAtUtc: '2026-12-01T10:00:00Z',
            message: 'All active records imported.',
          }
        : {
            success: false,
            recordsAdded: 0,
            recordsUpdated: 0,
            totalActiveCount: 15,
            syncedAtUtc: '2026-12-01T10:00:00Z',
            message: 'PhilHealth gateway rejected facility credentials.',
          },
      null,
    ];

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
        canWriteYakap: true,
      }),
      async ({ container }) => {
        // Dashboard metadata surfaced cleanly
        const metaText = collectText(container.querySelector('[data-testid="yakap-masterlist-meta"]'));
        expect(metaText).toContain('P10038831');
        expect(metaText).toContain('15');
        const kpiText = collectText(container.querySelector('[data-testid="yakap-submissions-kpi-row"]'));
        expect(kpiText).toContain('Accepted Records');
        expect(kpiText).toContain('9');

        const syncBtn = () => container.querySelector('[data-testid="yakap-sync-masterlist-btn"]');
        const syncResult = () => container.querySelector('[data-testid="yakap-masterlist-sync-result"]');

        // Trigger HTTP 200 with success: false
        await React.act(async () => {
          clickNode(syncBtn());
          await flushMicrotasks();
        });

        expect(errorToasts).toContain('PhilHealth gateway rejected facility credentials.');
        expect(successToasts.length).toBe(0);
        const failText = collectText(syncResult());
        expect(failText).toContain('Sync Failed');
        expect(failText).toContain('Sync Incomplete');
        expect(failText).toContain('PhilHealth gateway rejected facility credentials.');
        expect(failText).not.toContain('Synced');

        // 7-inclusive-day maximum range validation blocks sync when diff > 6 days (including 8 inclusive days: Nov 1..Nov 8)
        const startDateInput = container.querySelector('[data-testid="yakap-masterlist-start-date-input"]');
        const endDateInput = container.querySelector('[data-testid="yakap-masterlist-end-date-input"]');
        await React.act(async () => {
          startDateInput.__onChangeText('2026-11-01');
          endDateInput.__onChangeText('2026-11-08');
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('Date range cannot exceed 7 days');
        expect(isBtnDisabled(syncBtn())).toBe(true);

        // Fix date range within 7 inclusive days (diff === 6: Nov 1..Nov 7) and test success: true
        syncReturnSuccess = true;
        await React.act(async () => {
          endDateInput.__onChangeText('2026-11-07');
          await flushMicrotasks();
        });
        expect(isBtnDisabled(syncBtn())).toBe(false);
        await React.act(async () => {
          clickNode(syncBtn());
          await flushMicrotasks();
        });
        expect(successToasts).toContain('All active records imported.');
        expect(collectText(syncResult())).toContain('Synced');
        expect(collectText(syncResult())).toContain('20 Active Assigned Patients');
      },
    );
  });

  test('3. P0-4 & P1-4 RBAC gating disables writes for read-only users and skips sandbox API for non-admins (zero 403s)', async () => {
    saveOriginal('getYakapSubmissionsSummary');
    saveOriginal('getYakapSubmissions');
    saveOriginal('getYakapSandboxStatus');
    saveOriginal('syncYakapMasterlist');
    saveOriginal('pollYakapSubmissionStatus');
    saveOriginal('retryYakapSubmission');
    saveOriginal('setYakapSandboxScenario');

    let sandboxStatusCalls = 0;
    let syncCalls = 0;
    let pollCalls = 0;
    let retryCalls = 0;

    clinicService.getYakapSubmissionsSummary = async () => [
      {
        branchId: 'b-1',
        accreditationNo: 'P10038831',
        empaneledCount: 5,
        selectedCount: 5,
        acceptedUploadsCount: 1,
        pendingPollingCount: 1,
        rejectedOrFailedCount: 1,
        submissionsByType: {},
        masterlistTotalCount: 5,
      },
      null,
    ];
    clinicService.getYakapSubmissions = async () => [
      [
        {
          id: 'sub-pending',
          patientCode: 'PAT-001',
          accreditationNo: 'P10038831',
          caseNo: 'CASE-1',
          submissionType: 'FPE',
          reportStatus: 'Submitted',
          localTransactionNo: 'LOC-1',
          uploadTransactionNo: 'UPL-1',
          processingStatus: 'Pending',
          attemptCount: 1,
          errors: [],
        },
        {
          id: 'sub-rejected',
          patientCode: 'PAT-002',
          accreditationNo: 'P10038831',
          caseNo: 'CASE-2',
          submissionType: 'Selection',
          reportStatus: 'Failed',
          localTransactionNo: 'LOC-2',
          uploadTransactionNo: null,
          processingStatus: 'Rejected',
          attemptCount: 2,
          lastErrorMessage: 'Missing birthdate',
          errors: [{ fieldPath: 'patient.birthDate', issue: 'Date required', errorCode: 'E01' }],
        },
      ],
      null,
    ];
    clinicService.getYakapSandboxStatus = async () => {
      sandboxStatusCalls += 1;
      return [
        {
          currentScenario: 'HappyPath',
          beneficiariesCount: 10,
          selectionsCount: 4,
          empanelmentsCount: 8,
          uploadsCount: 3,
          otpsCount: 1,
        },
        null,
      ];
    };
    clinicService.syncYakapMasterlist = async () => {
      syncCalls += 1;
      return [{ success: true, recordsAdded: 0, recordsUpdated: 0, totalActiveCount: 5, syncedAtUtc: '' }, null];
    };
    clinicService.pollYakapSubmissionStatus = async () => {
      pollCalls += 1;
      return [{ id: 'sub-pending', processingStatus: 'Accepted' } as any, null];
    };
    clinicService.retryYakapSubmission = async () => {
      retryCalls += 1;
      return [{ id: 'sub-rejected', processingStatus: 'Queued' } as any, null];
    };
    clinicService.setYakapSandboxScenario = async (scenario: string) => [
      {
        currentScenario: scenario,
        beneficiariesCount: 10,
        selectionsCount: 4,
        empanelmentsCount: 8,
        uploadsCount: 3,
        otpsCount: 1,
      },
      null,
    ];

    // Case A: Doctor with yakap:read ONLY (no yakap:write, no settings:manage)
    (globalThis as any).__mockAuthContext = {
      user: { id: 'doc-1', role: 'Doctor' },
      permissions: ['yakap:read'],
      can: (perm: string) => perm === 'yakap:read',
    };

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        expect(sandboxStatusCalls).toBe(0);
        expect(container.querySelector('[data-testid="yakap-sandbox-card"]')).toBeNull();
        expect(container.querySelector('[data-testid="yakap-readonly-notice"]')).not.toBeNull();

        const syncBtn = container.querySelector('[data-testid="yakap-sync-masterlist-btn"]');
        const pollBtn = container.querySelector('[data-testid="yakap-poll-submission-sub-pending"]');
        const retryBtn = container.querySelector('[data-testid="yakap-retry-submission-sub-rejected"]');

        expect(isBtnDisabled(syncBtn)).toBe(true);
        expect(isBtnDisabled(pollBtn)).toBe(true);
        expect(isBtnDisabled(retryBtn)).toBe(true);

        // No uploadTransactionNo on sub-rejected -> Check Status button hidden
        expect(container.querySelector('[data-testid="yakap-poll-submission-sub-rejected"]')).toBeNull();

        // Plain-language submission type (no raw FPE jargon)
        expect(collectText(container)).toContain('Annual Health Checkup');
        expect(collectText(container)).not.toContain('FPE');

        expect(syncCalls).toBe(0);
        expect(pollCalls).toBe(0);
        expect(retryCalls).toBe(0);
      },
    );

    // Case B: Admin with settings:manage sees Sandbox with friendly mode label (no raw HappyPath or 'Current · ')
    (globalThis as any).__mockAuthContext = {
      user: { id: 'admin-1', role: 'Admin' },
      permissions: ['yakap:read', 'yakap:write', 'settings:manage'],
      can: (perm: string) => ['yakap:read', 'yakap:write', 'settings:manage'].includes(perm),
    };

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        expect(sandboxStatusCalls).toBe(1);
        const sandboxCard = container.querySelector('[data-testid="yakap-sandbox-card"]');
        expect(sandboxCard).not.toBeNull();
        const sbText = collectText(sandboxCard);
        expect(sbText).toContain('Active mode: Normal (Success)');
        expect(sbText).not.toContain('HappyPath');
        expect(sbText).not.toContain('Current · ');

        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-sandbox-scenario-ServerError"]'));
          await flushMicrotasks();
        });
        expect(collectText(container.querySelector('[data-testid="yakap-sandbox-card"]'))).toContain(
          'Active mode: Offline Outage',
        );
      },
    );
  });

  test('4. P1-7 Lazy-loads GAMOT formulary only on gamot tab, scopes GAMOT KPIs to gamot tab, formats ledger PIN, and paginates >50 items', async () => {
    saveOriginal('getGamotFormulary');
    saveOriginal('getGamotLedger');
    saveOriginal('validateUpsc');

    let formularyCalls = 0;
    const fiftyFiveDrugs = Array.from({ length: 55 }, (_, i) => ({
      drugCode: `DRG-${String(i + 1).padStart(3, '0')}`,
      genericName: i === 0 ? 'Amlodipine' : `Medicine ${i + 1}`,
      dosage: '5mg',
      form: 'Tablet',
      therapeuticCategory: i < 20 ? 'Antihypertensive' : 'Analgesic',
      referenceUnitPrice: 2.5,
      requiresSpecialistRecommendation: false,
    }));

    clinicService.getGamotFormulary = async () => {
      formularyCalls += 1;
      return [fiftyFiveDrugs as any, null];
    };
    clinicService.getGamotLedger = async () => [
      {
        patientName: 'Maria Santos',
        philHealthIdentificationNumber: '123456789018',
        benefitYear: 2026,
        annualAllocation: 20000,
        totalAmountUtilized: 2500,
        remainingBalance: 17500,
        transactions: [
          {
            id: 'tx-1',
            genericName: 'Amlodipine',
            dispensingPharmacistName: 'RPh Cruz',
            uniquePrescriptionSecurityCode: 'UPSC-2026-9988',
            totalGamotAmount: 250,
            quantityDispensed: 30,
          },
        ],
      } as any,
      null,
    ];
    clinicService.validateUpsc = async ({ uniquePrescriptionSecurityCode }) => [
      {
        uniquePrescriptionSecurityCode,
        isValid: true,
      } as any,
      null,
    ];

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container, rerender }) => {
        // Not loaded on pin-checker
        expect(formularyCalls).toBe(0);
        expect(container.querySelector('[data-testid="yakap-gamot-kpi-row"]')).toBeNull();

        // Switch to gamot -> loads formulary once and displays KPIs inside gamot tab
        await rerender(
          React.createElement(PhilHealthYakapToolsSection, {
            activeTool: 'gamot',
            onSelectTool: () => {},
            canAccess: true,
          }),
        );
        expect(formularyCalls).toBe(1);
        expect(container.querySelector('[data-testid="yakap-gamot-kpi-row"]')).not.toBeNull();
        expect(collectText(container)).toContain('Show more (5 remaining)');

        // Paginate formulary
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-formulary-show-more-btn"]'));
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('Medicine 55');

        // Search -> empty state -> Reset filters restores list
        const searchBar = container.querySelector('[data-testid="yakap-formulary-search"]')?.querySelector('input');
        await React.act(async () => {
          searchBar.__onChangeText('nonexistent-drug-xyz');
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('No matching drugs');
        const resetBtn = container.querySelector('[data-testid="yakap-formulary-reset-filters-btn"]');
        expect(resetBtn).not.toBeNull();
        await React.act(async () => {
          clickNode(resetBtn);
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('Amlodipine');

        // Lookup GAMOT ledger -> formats unformatted PIN cleanly
        const gamotPinInput = container.querySelector('[data-testid="yakap-gamot-pin-input"]')?.querySelector('input');
        await React.act(async () => {
          gamotPinInput.__onChangeText('123456789018');
          await flushMicrotasks();
        });
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-gamot-check-balance-btn"]'));
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('12-345678901-8');
        expect(collectText(container)).toContain('UPSC-2026-9988');

        // UPSC button disabled when empty (replaces blocking Alert.alert) and works when filled
        const upscBtn = () => container.querySelector('[data-testid="yakap-verify-upsc-btn"]');
        const upscInput = container.querySelector('[data-testid="yakap-upsc-input"]');
        expect(isBtnDisabled(upscBtn())).toBe(true);
        await React.act(async () => {
          upscInput.__onChangeText('UPSC-2026-9988');
          await flushMicrotasks();
        });
        expect(isBtnDisabled(upscBtn())).toBe(false);
        await React.act(async () => {
          clickNode(upscBtn());
          await flushMicrotasks();
        });
        expect(collectText(container.querySelector('[data-testid="yakap-upsc-result"]'))).toContain(
          'Security Check Passed',
        );

        // Switch back to pin-checker -> GAMOT KPIs MUST NOT appear outside gamot tab
        await rerender(
          React.createElement(PhilHealthYakapToolsSection, {
            activeTool: 'pin-checker',
            onSelectTool: () => {},
            canAccess: true,
          }),
        );
        expect(container.querySelector('[data-testid="yakap-gamot-kpi-row"]')).toBeNull();
      },
    );
  });

  test('5. Readiness banner falls back to operations summary when settings is null and routes to Settings -> philhealth', async () => {
    saveOriginal('getOperationsSummary');
    (globalThis as any).__mockClinicContext = {
      facilityName: 'NextStep Primary Care',
      accreditationNumber: '',
      settings: null,
    };

    let opsCalls = 0;
    clinicService.getOperationsSummary = async () => {
      opsCalls += 1;
      return [
        {
          clinicId: 'c-1',
          tenantId: 't-1',
          clinicName: 'NextStep Primary Care',
          isJoinEnabled: true,
          tvDisplayMaskPatientNames: true,
          tvDisplayShowPhysicianName: true,
          isPhilHealthConfigured: false,
          accreditationNumber: 'P90012345',
        },
        null,
      ];
    };

    const openedTabs: string[] = [];

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
        canViewSettings: true,
        onOpenSettingsTab: (tab) => openedTabs.push(tab),
      }),
      async ({ container }) => {
        expect(opsCalls).toBe(1);
        const banner = container.querySelector('[data-testid="yakap-readiness-banner"]');
        expect(banner).not.toBeNull();
        expect(collectText(banner)).toContain('PhilHealth clinic setup incomplete');

        const cfgBtn = container.querySelector('[data-testid="yakap-configure-settings-btn"]');
        expect(cfgBtn).not.toBeNull();
        await React.act(async () => {
          clickNode(cfgBtn);
          await flushMicrotasks();
        });
        expect(openedTabs).toEqual(['philhealth']);
      },
    );
  });

  test('6. Submissions filtering, expandable field errors, terminal Check Status hiding, pagination, and isolated row loading states', async () => {
    saveOriginal('getYakapSubmissionsSummary');
    saveOriginal('getYakapSubmissions');
    saveOriginal('pollYakapSubmissionStatus');

    clinicService.getYakapSubmissionsSummary = async () => [
      {
        branchId: 'b-1',
        accreditationNo: 'P10038831',
        empaneledCount: 30,
        selectedCount: 30,
        acceptedUploadsCount: 20,
        pendingPollingCount: 5,
        rejectedOrFailedCount: 2,
        submissionsByType: {},
        masterlistTotalCount: 30,
      },
      null,
    ];

    const page1 = [
      {
        id: 'sub-1',
        patientCode: 'PAT-101',
        accreditationNo: 'P10038831',
        caseNo: 'C-101',
        submissionType: 'FPE',
        reportStatus: 'Submitted',
        localTransactionNo: 'LOC-101',
        uploadTransactionNo: 'UPL-101',
        processingStatus: 'Pending',
        attemptCount: 1,
        errors: [],
      },
      {
        id: 'sub-2',
        patientCode: 'PAT-102',
        accreditationNo: 'P10038831',
        caseNo: 'C-102',
        submissionType: 'Consultation',
        reportStatus: 'Submitted',
        localTransactionNo: 'LOC-102',
        uploadTransactionNo: 'UPL-102',
        processingStatus: 'Pending',
        attemptCount: 1,
        errors: [],
      },
      {
        id: 'sub-3',
        patientCode: 'PAT-103',
        accreditationNo: 'P10038831',
        caseNo: 'C-103',
        submissionType: 'FPE',
        reportStatus: 'Accepted',
        localTransactionNo: 'LOC-103',
        uploadTransactionNo: 'UPL-103',
        processingStatus: 'Accepted',
        attemptCount: 1,
        errors: [],
      },
      {
        id: 'sub-4',
        patientCode: 'PAT-104',
        accreditationNo: 'P10038831',
        caseNo: 'C-104',
        submissionType: 'FPE',
        reportStatus: 'Rejected',
        localTransactionNo: 'LOC-104',
        uploadTransactionNo: 'UPL-104',
        processingStatus: 'Rejected',
        attemptCount: 2,
        lastErrorMessage: 'Field validation failed',
        errors: [
          { fieldPath: 'vitals.bloodPressure', issue: 'Systolic required', errorCode: 'BP01' },
        ],
      },
      ...Array.from({ length: 21 }, (_, idx) => ({
        id: `sub-pad-${idx}`,
        patientCode: `PAT-PAD-${idx}`,
        accreditationNo: 'P10038831',
        caseNo: `C-PAD-${idx}`,
        submissionType: 'Consultation',
        reportStatus: 'Accepted',
        localTransactionNo: `LOC-PAD-${idx}`,
        uploadTransactionNo: `UPL-PAD-${idx}`,
        processingStatus: 'Accepted',
        attemptCount: 1,
        errors: [],
      })),
    ];

    clinicService.getYakapSubmissions = async (params) => {
      if (params?.page === 2) {
        return [
          [
            {
              id: 'sub-page2',
              patientCode: 'PAT-201',
              accreditationNo: 'P10038831',
              caseNo: 'C-201',
              submissionType: 'Consultation',
              reportStatus: 'Accepted',
              localTransactionNo: 'LOC-201',
              uploadTransactionNo: 'UPL-201',
              processingStatus: 'Completed',
              attemptCount: 1,
              errors: [],
            },
          ],
          null,
        ];
      }
      return [page1, null];
    };

    let resolvePoll1: ((val: any) => void) | null = null;
    clinicService.pollYakapSubmissionStatus = (id: string) =>
      new Promise((resolve) => {
        if (id === 'sub-1') {
          resolvePoll1 = () => resolve([{ id: 'sub-1', processingStatus: 'Accepted' }, null]);
        } else {
          resolve([{ id, processingStatus: 'Pending' }, null]);
        }
      });

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
        canWriteYakap: true,
      }),
      async ({ container }) => {
        // Terminal Accepted row hides Check Status
        expect(container.querySelector('[data-testid="yakap-poll-submission-sub-3"]')).toBeNull();
        // Pending rows show Check Status
        const poll1 = () => container.querySelector('[data-testid="yakap-poll-submission-sub-1"]');
        const poll2 = () => container.querySelector('[data-testid="yakap-poll-submission-sub-2"]');
        expect(poll1()).not.toBeNull();
        expect(poll2()).not.toBeNull();

        // Isolated action state: clicking poll on sub-1 disables ONLY sub-1, NOT sub-2
        await React.act(async () => {
          clickNode(poll1());
          await flushMicrotasks(2);
        });
        expect(isBtnDisabled(poll1())).toBe(true);
        expect(isBtnDisabled(poll2())).toBe(false);

        await React.act(async () => {
          resolvePoll1?.(null);
          await flushMicrotasks();
        });

        // Expandable field-level errors on sub-4
        expect(container.querySelector('[data-testid="yakap-submission-errors-sub-4"]')).toBeNull();
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-submission-errors-toggle-sub-4"]'));
          await flushMicrotasks();
        });
        const errPanel = container.querySelector('[data-testid="yakap-submission-errors-sub-4"]');
        expect(errPanel).not.toBeNull();
        expect(collectText(errPanel)).toContain('vitals.bloodPressure');
        expect(collectText(errPanel)).toContain('BP01');
        expect(collectText(errPanel)).toContain('Systolic required');

        // Status filter chips work
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-filter-attention"]'));
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('PAT-104');
        expect(collectText(container)).not.toContain('PAT-101');

        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-filter-all"]'));
          await flushMicrotasks();
        });

        // Show more pagination loads page 2
        const showMore = container.querySelector('[data-testid="yakap-submissions-show-more-btn"]');
        expect(showMore).not.toBeNull();
        await React.act(async () => {
          clickNode(showMore);
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('PAT-201');
      },
    );
  });

  test('7. Static markup across all 3 Yakap sub-tools excludes every forbidden jargon acronym', () => {
    const bannedUiTerms = [
      'PCAPI',
      'PCU',
      'FPE',
      'eKAS',
      'Annex C',
      'PMCC',
      'Konsulta',
      'SOAP auth',
      'Cipher key',
      'Transmittal',
      'Current · ',
    ];

    const pinHtml = renderToStaticMarkup(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
      }),
    );
    const gamotHtml = renderToStaticMarkup(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'gamot',
        onSelectTool: () => {},
        canAccess: true,
      }),
    );
    const masterlistHtml = renderToStaticMarkup(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
      }),
    );

    const combined = `${pinHtml}\n${gamotHtml}\n${masterlistHtml}`;
    for (const term of bannedUiTerms) {
      expect(combined).not.toContain(term);
    }
    expect(masterlistHtml).toContain('Sync Patient List');
    expect(masterlistHtml).toContain('Checkup Records &amp; Clinic Submissions');
    expect(pinHtml).toContain('PhilHealth Yakap tools');
  });

  test('8. Wave 3 PIN Parity: rejects all-zeros, rejects >12 digits without truncation, and normalizes remainder===1 (10 -> 0)', () => {
    const allZeros = validatePhilHealthPinMod11('00-000000000-0');
    expect(allZeros.isValid).toBe(false);
    expect(allZeros.isComplete).toBe(true);
    expect(allZeros.errorMessage).toContain('all zeros');

    const tooLong = validatePhilHealthPinMod11('12345678901899');
    expect(tooLong.isValid).toBe(false);
    expect(tooLong.isComplete).toBe(false);
    expect(tooLong.digitsCount).toBe(14);
    expect(tooLong.errorMessage).toContain('12 digits');

    // Remainder === 1 -> raw expectedCheckDigit 10 maps to actual check digit 0
    const rem1Valid = validatePhilHealthPinMod11('01-025000001-0');
    expect(rem1Valid.isValid).toBe(true);
    expect(rem1Valid.expectedCheckDigit).toBe(10);
    expect(rem1Valid.actualCheckDigit).toBe(0);

    const rem1Mismatch = validatePhilHealthPinMod11('01-025000001-3');
    expect(rem1Mismatch.isValid).toBe(false);
    expect(rem1Mismatch.expectedCheckDigit).toBe(10);
    expect(rem1Mismatch.errorMessage).toContain('expected 0 (or 10), found 3');
  });

  test('9. Wave 3 PIN Checker: classifies setup/endpoint/auth issues and not-found-in-registry as warning states instead of red Invalid PIN', async () => {
    saveOriginal('validatePhilHealthPin');
    let caseKind: 'setup' | 'endpoint' | 'not_found' = 'setup';

    clinicService.validatePhilHealthPin = async () => {
      if (caseKind === 'setup') {
        return [
          {
            isValid: false,
            formattedPin: '12-345678901-8',
            isSequenceValid: true,
            isPhilHealthVerified: false,
            isServerError: false,
            failureReason: 'PhilHealth Connection URL is not configured for this clinic.',
          } as any,
          null,
        ];
      }
      if (caseKind === 'endpoint') {
        return [
          {
            isValid: false,
            formattedPin: '12-345678901-8',
            isSequenceValid: true,
            isPhilHealthVerified: false,
            isServerError: false,
            failureReason: 'PhilHealth endpoint not found (404).',
          } as any,
          null,
        ];
      }
      return [
        {
          isValid: false,
          formattedPin: '12-345678901-8',
          isSequenceValid: true,
          isPhilHealthVerified: false,
          isServerError: false,
          failureReason: 'PIN not found in PhilHealth registry.',
        } as any,
        null,
      ];
    };

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        const pinInput = container.querySelector('[data-testid="yakap-pin-checker-input"]')?.querySelector('input');
        const verifyBtn = () => container.querySelector('[data-testid="yakap-verify-pin-btn"]');
        const resultBox = () => container.querySelector('[data-testid="yakap-pin-check-result"]');

        await React.act(async () => {
          pinInput.__onChangeText('123456789018');
          await flushMicrotasks();
        });

        // Case A: Clinic setup / missing URL
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('PhilHealth Setup Required');
        expect(collectText(resultBox())).not.toContain('Invalid PIN');
        expect(container.querySelector('[data-testid="yakap-pin-copy-btn"]')).not.toBeNull();

        // Case B: Endpoint not found
        caseKind = 'endpoint';
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Registry Unavailable');
        expect(collectText(resultBox())).not.toContain('Invalid PIN');

        // Case C: Valid sequence but PIN not found in registry
        caseKind = 'not_found';
        await React.act(async () => {
          clickNode(verifyBtn());
          await flushMicrotasks();
        });
        expect(collectText(resultBox())).toContain('Not Found in Registry');
        expect(collectText(resultBox())).toContain('12-345678901-8');
        expect(collectText(resultBox())).not.toContain('Invalid PIN');
        expect(container.querySelector('[data-testid="yakap-pin-copy-btn"]')).not.toBeNull();
      },
    );
  });

  test('10. Wave 3 GAMOT Ledger, Formulary & UPSC: gates Check balance on valid PIN, renders dispense status/meta, handles zero allocation, searches dosage/form', async () => {
    saveOriginal('getGamotFormulary');
    saveOriginal('getGamotLedger');
    saveOriginal('validateUpsc');

    let ledgerCalls = 0;
    let returnZeroAllocation = false;

    clinicService.getGamotFormulary = async () => [
      [
        {
          drugCode: 'DRG-AMX',
          genericName: 'Amoxicillin',
          dosage: '250mg/5mL',
          form: 'Oral Suspension',
          therapeuticCategory: 'Antibiotic',
          referenceUnitPrice: 45,
          requiresSpecialistRecommendation: false,
        },
        {
          drugCode: 'DRG-MET',
          genericName: 'Metformin',
          dosage: '500mg',
          form: 'Film-Coated Tablet',
          therapeuticCategory: 'Antidiabetic',
          referenceUnitPrice: 3.5,
          requiresSpecialistRecommendation: false,
        },
      ] as any,
      null,
    ];

    clinicService.getGamotLedger = async () => {
      ledgerCalls += 1;
      if (returnZeroAllocation) {
        return [
          {
            id: 'led-zero',
            patientName: 'Zero Allocation Patient',
            philHealthIdentificationNumber: '123456789018',
            benefitYear: '2026',
            annualAllocation: 0,
            totalAmountUtilized: 0,
            remainingBalance: 0,
            transactions: [],
          } as any,
          null,
        ];
      }
      return [
        {
          id: 'led-1',
          patientName: 'Maria Santos',
          philHealthIdentificationNumber: '123456789018',
          benefitYear: '2026',
          annualAllocation: 20000,
          totalAmountUtilized: 500,
          remainingBalance: 19500,
          transactions: [
            {
              id: 'tx-disp',
              prescriptionNumber: 'RX-2026-001',
              transactionDate: '2026-11-15T09:30:00Z',
              genericName: 'Metformin',
              dispensingPharmacistName: 'RPh Cruz',
              uniquePrescriptionSecurityCode: 'UPSC-1001',
              totalGamotAmount: 500,
              patientCoPay: 25,
              quantityDispensed: 30,
              status: 'Dispensed',
            },
            {
              id: 'tx-rev',
              prescriptionNumber: 'RX-2026-002',
              transactionDate: '2026-11-16T10:00:00Z',
              genericName: 'Amoxicillin',
              dispensingPharmacistName: 'RPh Reyes',
              uniquePrescriptionSecurityCode: 'UPSC-1002',
              totalGamotAmount: 350,
              patientCoPay: 0,
              quantityDispensed: 1,
              status: 'Reversed',
            },
          ],
        } as any,
        null,
      ];
    };

    clinicService.validateUpsc = async ({ uniquePrescriptionSecurityCode }) => [
      {
        uniquePrescriptionSecurityCode,
        isValid: false,
      } as any,
      null,
    ];

    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'gamot',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        const pinInput = container.querySelector('[data-testid="yakap-gamot-pin-input"]')?.querySelector('input');
        const checkBtn = () => container.querySelector('[data-testid="yakap-gamot-check-balance-btn"]');

        // Short, invalid check digit, and all-zeros PINs MUST keep Check balance disabled (0 calls)
        for (const badPin of ['12345', '123456789019', '000000000000']) {
          await React.act(async () => {
            pinInput.__onChangeText(badPin);
            await flushMicrotasks();
          });
          expect(isBtnDisabled(checkBtn())).toBe(true);
        }
        expect(ledgerCalls).toBe(0);

        // Valid Mod-11 PIN enables Check balance and renders dispense status badges + metadata
        await React.act(async () => {
          pinInput.__onChangeText('123456789018');
          await flushMicrotasks();
        });
        expect(isBtnDisabled(checkBtn())).toBe(false);
        await React.act(async () => {
          clickNode(checkBtn());
          await flushMicrotasks();
        });
        expect(ledgerCalls).toBe(1);
        expect(collectText(container.querySelector('[data-testid="yakap-gamot-tx-status-tx-disp"]'))).toContain(
          'Dispensed',
        );
        expect(collectText(container.querySelector('[data-testid="yakap-gamot-tx-status-tx-rev"]'))).toContain(
          'Reversed',
        );
        const dispRowText = collectText(container.querySelector('[data-testid="yakap-gamot-tx-row-tx-disp"]'));
        expect(dispRowText).toContain('RX-2026-001');
        expect(dispRowText).toContain('Co-pay');
        expect(dispRowText).toContain('25.00');

        // Zero-allocation edge case shows neutral 'No active allocation' (not green remaining)
        returnZeroAllocation = true;
        await React.act(async () => {
          clickNode(checkBtn());
          await flushMicrotasks();
        });
        expect(collectText(container.querySelector('[data-testid="yakap-gamot-remaining-badge"]'))).toContain(
          'No active allocation',
        );

        // Formulary search filters by dosage AND form
        const searchBar = container.querySelector('[data-testid="yakap-formulary-search"]')?.querySelector('input');
        await React.act(async () => {
          searchBar.__onChangeText('250mg/5mL');
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('Amoxicillin');
        expect(collectText(container)).not.toContain('Film-Coated Tablet');

        await React.act(async () => {
          searchBar.__onChangeText('Film-Coated');
          await flushMicrotasks();
        });
        expect(collectText(container)).toContain('Metformin');
        expect(collectText(container)).not.toContain('Oral Suspension');

        // Invalid UPSC shows clarified standalone message
        const upscInput = container.querySelector('[data-testid="yakap-upsc-input"]');
        await React.act(async () => {
          upscInput.__onChangeText('BAD-UPSC-001');
          await flushMicrotasks();
        });
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-verify-upsc-btn"]'));
          await flushMicrotasks();
        });
        expect(collectText(container.querySelector('[data-testid="yakap-upsc-result"]'))).toContain(
          'Code Invalid or Already Used',
        );
      },
    );
  });

  test('11. Wave 3 Masterlist Date Range, Backend Status Filter Params, and Fail-Closed effectiveCanWriteYakap', async () => {
    // Pure validation checks for single-date startDate & 7-inclusive-day window (diff <= 6)
    expect(validateMasterlistDateRange('2026-11-01', '2026-11-07', '2026-12-01').isValid).toBe(true);
    expect(validateMasterlistDateRange('2026-11-01', '2026-11-08', '2026-12-01').isValid).toBe(false);
    const futureStart = validateMasterlistDateRange('2026-12-05', '', '2026-12-01');
    expect(futureStart.isValid).toBe(false);
    expect(futureStart.startError).toContain('future');
    const oldSingleStart = validateMasterlistDateRange('2026-11-15', '', '2026-12-01');
    expect(oldSingleStart.isValid).toBe(true);
    expect(oldSingleStart.rangeWarning).toContain('End Date');

    saveOriginal('getYakapSubmissionsSummary');
    saveOriginal('getYakapSubmissions');

    const submissionCalls: Array<{ status?: string; page?: number }> = [];
    clinicService.getYakapSubmissionsSummary = async () => [
      {
        branchId: 'b-1',
        accreditationNo: 'P10038831',
        empaneledCount: 40,
        selectedCount: 40,
        acceptedUploadsCount: 30,
        pendingPollingCount: 3,
        rejectedOrFailedCount: 1,
        submissionsByType: {},
        masterlistTotalCount: 40,
      },
      null,
    ];
    clinicService.getYakapSubmissions = async (params) => {
      submissionCalls.push({ status: params?.status, page: params?.page });
      if (params?.status === 'Rejected') {
        return [
          [
            {
              id: 'sub-page3-rej',
              patientCode: 'PAT-DEEP-REJ',
              accreditationNo: 'P10038831',
              caseNo: 'C-999',
              submissionType: 'FPE',
              reportStatus: 'Rejected',
              localTransactionNo: 'LOC-999',
              uploadTransactionNo: 'UPL-999',
              processingStatus: 'Rejected',
              attemptCount: 1,
              errors: [],
            },
          ],
          null,
        ];
      }
      return [[], null];
    };

    // Unauthenticated (no __mockAuthContext, no explicit canWriteYakap) -> fails closed (read-only)
    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'masterlist',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        expect(container.querySelector('[data-testid="yakap-readonly-notice"]')).not.toBeNull();
        expect(isBtnDisabled(container.querySelector('[data-testid="yakap-sync-masterlist-btn"]'))).toBe(true);

        // Clicking Needs Attention queries backend with status=Rejected and status=Failed
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-filter-attention"]'));
          await flushMicrotasks();
        });
        expect(submissionCalls.some((c) => c.status === 'Rejected')).toBe(true);
        expect(submissionCalls.some((c) => c.status === 'Failed')).toBe(true);
        expect(collectText(container)).toContain('PAT-DEEP-REJ');

        // Clicking Accepted queries backend with status=Accepted and keeps filter bar visible even when empty
        await React.act(async () => {
          clickNode(container.querySelector('[data-testid="yakap-filter-accepted"]'));
          await flushMicrotasks();
        });
        expect(submissionCalls.some((c) => c.status === 'Accepted')).toBe(true);
        expect(container.querySelector('[data-testid="yakap-submissions-filter-row"]')).not.toBeNull();
        expect(collectText(container)).toContain('No submissions match this filter');
      },
    );
  });

  test('12. Canonical Input primitive unification & Enter-to-submit across Yakap inputs', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const pinSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/ui/PhilHealthPinInput.tsx'),
      'utf8',
    );
    const dateSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/ui/ValidatedDateInput.tsx'),
      'utf8',
    );
    expect(pinSrc).toContain("import Input,");
    expect(pinSrc).not.toContain("import { TextInput } from './Text'");
    expect(dateSrc).toContain("import Input,");
    expect(dateSrc).not.toContain("import { TextInput } from './Text'");

    saveOriginal('validatePhilHealthPin');
    saveOriginal('getGamotLedger');
    saveOriginal('validateUpsc');
    saveOriginal('getGamotFormulary');

    let pinVerifyCount = 0;
    let gamotSearchCount = 0;
    let upscVerifyCount = 0;

    clinicService.validatePhilHealthPin = async () => {
      pinVerifyCount += 1;
      return [
        {
          isValid: true,
          status: 'verified',
          formattedPin: '12-345678901-8',
          memberName: 'JUAN DELA CRUZ',
          memberType: 'MEMBER',
          message: 'Active member.',
        } as any,
        null,
      ];
    };
    clinicService.getGamotFormulary = async () => [[], null];
    clinicService.getGamotLedger = async () => {
      gamotSearchCount += 1;
      return [
        {
          patientName: 'JUAN DELA CRUZ',
          philHealthIdentificationNumber: '123456789018',
          benefitYear: 2026,
          annualAllocation: 20000,
          totalAmountUtilized: 0,
          remainingBalance: 20000,
          transactions: [],
        } as any,
        null,
      ];
    };
    clinicService.validateUpsc = async ({ uniquePrescriptionSecurityCode }) => {
      upscVerifyCount += 1;
      return [{ isValid: true, uniquePrescriptionSecurityCode } as any, null];
    };

    // 1. PIN Check Enter-to-submit
    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'pin-checker',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        const pinInput = container
          .querySelector('[data-testid="yakap-pin-checker-input"]')
          ?.querySelector('input');
        expect(pinInput).not.toBeNull();
        expect(typeof pinInput.__onSubmitEditing).toBe('function');

        await React.act(async () => {
          pinInput.__onChangeText('123456789018');
          await flushMicrotasks();
        });
        await React.act(async () => {
          pinInput.__onSubmitEditing();
          await flushMicrotasks();
        });
        expect(pinVerifyCount).toBe(1);
      },
    );

    // 2. GAMOT Balance & UPSC Check Enter-to-submit + unified Input rightAccessory chrome
    await withMountedDom(
      React.createElement(PhilHealthYakapToolsSection, {
        activeTool: 'gamot',
        onSelectTool: () => {},
        canAccess: true,
      }),
      async ({ container }) => {
        const gamotInput = container
          .querySelector('[data-testid="yakap-gamot-pin-input"]')
          ?.querySelector('input');
        expect(gamotInput).not.toBeNull();
        await React.act(async () => {
          gamotInput.__onChangeText('123456789018');
          await flushMicrotasks();
        });
        await React.act(async () => {
          gamotInput.__onSubmitEditing();
          await flushMicrotasks();
        });
        expect(gamotSearchCount).toBe(1);

        const upscInput = container.querySelector('[data-testid="yakap-upsc-input"]');
        const upscBtn = container.querySelector('[data-testid="yakap-verify-upsc-btn"]');
        expect(upscInput).not.toBeNull();
        expect(upscBtn).not.toBeNull();
        // Verify button is rendered as inline rightAccessory sibling inside the same Input accessory row
        expect(upscInput.parentNode?.parentNode?.contains(upscBtn)).toBe(true);

        await React.act(async () => {
          upscInput.__onChangeText('UPSC-ENTER-01');
          await flushMicrotasks();
        });
        await React.act(async () => {
          upscInput.__onSubmitEditing();
          await flushMicrotasks();
        });
        expect(upscVerifyCount).toBe(1);
      },
    );
  });
});
