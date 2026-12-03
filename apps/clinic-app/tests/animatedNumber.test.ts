import { describe, expect, test, mock, beforeEach } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';

(globalThis as any).__DEV__ = true;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let capturedTextProps: Array<{ style: Record<string, any>; props: Record<string, any> }> = [];

function flattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flattenStyle));
  }
  return typeof style === 'object' ? style : {};
}

const createMockComponent = (name: string) => {
  const Comp = ({ children, style, testID, accessibilityLabel, numberOfLines, ...rest }: any) => {
    const flat = flattenStyle(style);
    if (name === 'Text') {
      capturedTextProps.push({
        style: flat,
        props: { testID, accessibilityLabel, numberOfLines, ...rest },
      });
    }
    return React.createElement(
      name === 'Text' ? 'span' : 'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(numberOfLines !== undefined ? { 'data-number-of-lines': String(numberOfLines) } : {}),
        ...(Array.isArray(flat.fontVariant)
          ? { 'data-font-variant': flat.fontVariant.join(',') }
          : {}),
      },
      children
    );
  };
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  StyleSheet: {
    create: (s: any) => s,
    flatten: flattenStyle,
  },
  View: createMockComponent('View'),
  Text: createMockComponent('Text'),
  TextInput: createMockComponent('TextInput'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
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
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb(), stop: () => {} }),
    parallel: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Easing: { linear: (t: number) => t, ease: (t: number) => t, inOut: (fn: any) => fn },
}));

mock.module('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Path: 'Path',
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const { theme } = await import('../constants/theme');
const AnimatedNumber = (await import('../components/ui/AnimatedNumber')).default;

// =============================================================================
// Minimal Virtual DOM & Deterministic rAF Scheduler for React 19 Lifecycle Tests
// =============================================================================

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
  nodeValue: string = '';
  ownerDocument: any = null;

  constructor(nodeType: number, tagName: string, text = '', ownerDocument: any = null) {
    this.nodeType = nodeType;
    this.tagName = tagName.toUpperCase();
    this.nodeName = nodeType === 3 ? '#text' : nodeType === 8 ? '#comment' : this.tagName;
    this.nodeValue = text;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue;
    if (this.nodeType === 8) return '';
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.childNodes = [];
    if (val) {
      this.appendChild(new MiniNode(3, '', String(val), this.ownerDocument));
    }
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
    if (name.startsWith('data-')) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = String(val);
    }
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
}

function createMiniDom() {
  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    activeElement: null,
    body: null as any,
    documentElement: null as any,
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement(tag: string) {
      return new MiniNode(1, tag, '', doc);
    },
    createTextNode(text: string) {
      return new MiniNode(3, '', text, doc);
    },
    createComment(text: string) {
      return new MiniNode(8, '', text, doc);
    },
  };
  doc.documentElement = new MiniNode(1, 'html', '', doc);
  doc.body = new MiniNode(1, 'body', '', doc);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

interface RafHarness {
  scheduleCount: number;
  cancelCount: number;
  pendingCount: () => number;
  step: (timestampMs: number) => Promise<void>;
  rerender: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
  getText: () => string;
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function withMountedAnimatedNumber(
  initialElement: React.ReactElement,
  options: { reducedMotion?: boolean },
  run: (harness: RafHarness) => Promise<void>
) {
  const originalDoc = (globalThis as any).document;
  const originalWin = (globalThis as any).window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  const doc = createMiniDom();
  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  let scheduleCount = 0;
  let cancelCount = 0;

  const mockRaf = (cb: FrameRequestCallback): number => {
    scheduleCount += 1;
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  const mockCancelRaf = (id: number): void => {
    if (rafQueue.delete(id)) {
      cancelCount += 1;
    }
  };

  const win: any = {
    document: doc,
    event: undefined,
    navigator: { userAgent: 'bun-test' },
    HTMLElement: MiniNode,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Element: MiniNode,
    Node: MiniNode,
    SVGElement: MiniNode,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: (query: string) => ({
      matches: Boolean(options.reducedMotion) && query.includes('prefers-reduced-motion'),
    }),
  };
  doc.defaultView = win;

  (globalThis as any).document = doc;
  (globalThis as any).window = win;
  globalThis.requestAnimationFrame = mockRaf;
  globalThis.cancelAnimationFrame = mockCancelRaf;

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container);
  let unmounted = false;

  const renderElement = async (el: React.ReactElement) => {
    await React.act(async () => {
      root.render(el);
      await flushMicrotasks();
    });
  };

  const unmountRoot = async () => {
    if (unmounted) return;
    unmounted = true;
    await React.act(async () => {
      root.unmount();
      await flushMicrotasks();
    });
  };

  await renderElement(initialElement);

  const harness: RafHarness = {
    get scheduleCount() {
      return scheduleCount;
    },
    get cancelCount() {
      return cancelCount;
    },
    pendingCount: () => rafQueue.size,
    step: async (timestampMs: number) => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      await React.act(async () => {
        for (const [, cb] of entries) {
          cb(timestampMs);
        }
        await flushMicrotasks();
      });
    },
    rerender: renderElement,
    unmount: unmountRoot,
    getText: () => container.textContent,
  };

  try {
    await run(harness);
  } finally {
    await unmountRoot();
    (globalThis as any).document = originalDoc;
    (globalThis as any).window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  }
}

describe('AnimatedNumber', () => {
  beforeEach(() => {
    capturedTextProps = [];
  });

  test('renders currency, decimals, percentages, plain integers, and non-numeric strings verbatim with tabular-nums', () => {
    const cases: Array<{ value: string | number; expected: string }> = [
      { value: '₱1,250.00', expected: '₱1,250.00' },
      { value: '42.75', expected: '42.75' },
      { value: 18.5, expected: '18.5' },
      { value: '20%', expected: '20%' },
      { value: '98.5%', expected: '98.5%' },
      { value: 42, expected: '42' },
      { value: '1,024', expected: '1,024' },
      { value: 'I10', expected: 'I10' },
      { value: 'N/A', expected: 'N/A' },
      { value: '2026-11-27', expected: '2026-11-27' },
      { value: '—', expected: '—' },
    ];

    for (const c of cases) {
      capturedTextProps = [];
      const html = renderToStaticMarkup(
        React.createElement(AnimatedNumber, {
          value: c.value,
          testID: 'metric-value',
          accessibilityLabel: `Metric ${c.expected}`,
          color: theme.colors.primary,
          numberOfLines: 1,
        })
      );

      expect(html).toContain(c.expected);
      expect(html).toContain('data-font-variant="tabular-nums"');
      expect(html).toContain('data-testid="metric-value"');
      expect(html).toContain('data-number-of-lines="1"');
      expect(capturedTextProps).toHaveLength(1);
      expect(capturedTextProps[0].style.fontVariant).toEqual(['tabular-nums']);
      expect(capturedTextProps[0].style.color).toBe(theme.colors.primary);
    }
  });

  test('defaults to animateOnMount=false (instant mount) and smoothly rolls with ease-out cubic on value updates', async () => {
    await withMountedAnimatedNumber(
      React.createElement(AnimatedNumber, {
        value: '₱1,250.00',
        durationMs: 360,
      }),
      { reducedMotion: false },
      async (h) => {
        // Initial mount displays immediately without scheduling rAF
        expect(h.getText()).toBe('₱1,250.00');
        expect(h.scheduleCount).toBe(0);

        // Updating to a new peso figure starts a smooth roll from 1,250.00 -> 2,500.00
        await h.rerender(
          React.createElement(AnimatedNumber, {
            value: '₱2,500.00',
            durationMs: 360,
          })
        );
        expect(h.scheduleCount).toBe(1);
        expect(h.getText()).toBe('₱1,250.00');

        // Frame 1 establishes startTime = 1000ms (progress = 0)
        await h.step(1000);
        expect(h.getText()).toBe('₱1,250.00');

        // Frame 2 at midpoint (+180ms / 360ms => ease-out cubic = 1 - 0.5^3 = 0.875 => 1250 + 1250*0.875 = 2343.75)
        await h.step(1180);
        expect(h.getText()).toBe('₱2,343.75');

        // Frame 3 at completion (+360ms) lands on exact target string
        await h.step(1360);
        expect(h.getText()).toBe('₱2,500.00');
        expect(h.pendingCount()).toBe(0);
      }
    );
  });

  test('animateOnMount=true counts up from zero through formatted frames and cancels rAF on unmount', async () => {
    await withMountedAnimatedNumber(
      React.createElement(AnimatedNumber, {
        value: '₱1,250.00',
        animateOnMount: true,
        durationMs: 400,
      }),
      { reducedMotion: false },
      async (h) => {
        expect(h.scheduleCount).toBe(1);
        expect(h.getText()).toBe('₱0.00');

        // Anchor t=0, then advance halfway (+200ms => eased 0.875 => 1093.75)
        await h.step(500);
        expect(h.getText()).toBe('₱0.00');

        await h.step(700);
        expect(h.getText()).toBe('₱1,093.75');
        expect(h.pendingCount()).toBe(1);

        // Unmounting mid-animation cancels the pending frame cleanly
        await h.unmount();
        expect(h.cancelCount).toBeGreaterThanOrEqual(1);
        expect(h.pendingCount()).toBe(0);
      }
    );
  });

  test('respects prefers-reduced-motion: reduce by bypassing rAF for animateOnMount and updates', async () => {
    await withMountedAnimatedNumber(
      React.createElement(AnimatedNumber, {
        value: '₱1,250.00',
        animateOnMount: true,
      }),
      { reducedMotion: true },
      async (h) => {
        expect(h.getText()).toBe('₱1,250.00');
        expect(h.scheduleCount).toBe(0);

        await h.rerender(
          React.createElement(AnimatedNumber, {
            value: '98.5%',
            animateOnMount: true,
          })
        );
        expect(h.getText()).toBe('98.5%');
        expect(h.scheduleCount).toBe(0);
      }
    );
  });

  test('animated=false renders immediately on mount and across value updates without scheduling rAF', async () => {
    await withMountedAnimatedNumber(
      React.createElement(AnimatedNumber, {
        value: '₱1,250.00',
        animated: false,
        animateOnMount: true,
      }),
      { reducedMotion: false },
      async (h) => {
        expect(h.getText()).toBe('₱1,250.00');
        expect(h.scheduleCount).toBe(0);

        await h.rerender(
          React.createElement(AnimatedNumber, {
            value: 750,
            animated: false,
            animateOnMount: true,
          })
        );
        expect(h.getText()).toBe('750');
        expect(h.scheduleCount).toBe(0);
      }
    );
  });

  test('non-numeric strings bypass animation and render verbatim even with animateOnMount=true', async () => {
    await withMountedAnimatedNumber(
      React.createElement(AnimatedNumber, {
        value: 'Pending',
        animateOnMount: true,
      }),
      { reducedMotion: false },
      async (h) => {
        expect(h.getText()).toBe('Pending');
        expect(h.scheduleCount).toBe(0);

        await h.rerender(
          React.createElement(AnimatedNumber, {
            value: '—',
            animateOnMount: true,
          })
        );
        expect(h.getText()).toBe('—');
        expect(h.scheduleCount).toBe(0);
      }
    );
  });
});
