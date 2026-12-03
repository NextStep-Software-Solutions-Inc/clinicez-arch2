import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  theme,
} from '../../constants/theme';
import { applyFontFamily } from '../../constants/fonts';

interface ActiveTooltip {
  text: string;
  x: number;
  y: number;
  right?: number;
  placement: 'top' | 'bottom' | 'right';
  align: 'center' | 'left' | 'right';
}

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

function getPortal() {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('react-dom') as typeof import('react-dom')).createPortal;
    } catch {
      return null;
    }
  }
  return null;
}

function isNodeHorizontallyClipped(node: HTMLElement): boolean {
  if (node.offsetWidth <= 0 && node.offsetHeight <= 0) return false;
  return node.scrollWidth > node.clientWidth + 1;
}

function isElementTruncated(el: HTMLElement): boolean {
  if (isNodeHorizontallyClipped(el)) {
    return true;
  }
  const descendants = el.querySelectorAll<HTMLElement>('[data-truncate="true"], [dir="auto"]');
  for (let i = 0; i < descendants.length; i += 1) {
    const child = descendants[i];
    if (isNodeHorizontallyClipped(child)) {
      return true;
    }
  }
  return false;
}

function hasSingleLineTruncationStyle(el: HTMLElement): boolean {
  if (el.getAttribute('data-truncate') === 'true') return true;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return false;
  }
  const cs = window.getComputedStyle(el);
  return (
    cs.textOverflow === 'ellipsis' ||
    (cs.whiteSpace === 'nowrap' && cs.overflowX === 'hidden')
  );
}

function shouldDisplayTooltip(el: HTMLElement, tooltipText: string): boolean {
  const mode = el.getAttribute('data-tooltip-trigger');
  if (mode === 'always') {
    return true;
  }
  if (isElementTruncated(el)) {
    return true;
  }
  const visibleText = (el.innerText || '').replace(/\s+/g, ' ').trim();
  if (!visibleText) {
    return true;
  }
  if (visibleText.toLowerCase() !== tooltipText.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function computeTooltipPosition(target: HTMLElement): Omit<ActiveTooltip, 'text'> {
  const rect = target.getBoundingClientRect();
  const slot = target.getAttribute('data-slot');
  const vw = window.innerWidth;
  const edgeMargin = 12;

  // Collapsed icon-rail sidebar items & logo float cleanly to the right of the rail
  // so they never obscure neighboring vertical nav icons.
  if ((slot === 'sidebar-nav' || slot === 'sidebar-logo') && rect.right <= 96) {
    return {
      x: Math.min(vw - edgeMargin, rect.right + 10),
      y: rect.top + rect.height / 2,
      placement: 'right',
      align: 'left',
    };
  }

  const centerX = rect.left + rect.width / 2;
  const explicitPlacement = target.getAttribute('data-tooltip-placement');
  const placeBelow =
    explicitPlacement === 'bottom' || (explicitPlacement !== 'top' && rect.top < 48);
  const placement: 'top' | 'bottom' = placeBelow ? 'bottom' : 'top';
  const y = placeBelow ? rect.bottom + 8 : rect.top - 8;

  // Right-edge targets (e.g. header Notifications bell, Export, Mobile avatar) anchor right-aligned
  // so CSS never squeezes the fixed box against the right edge of the viewport.
  if (vw - centerX < 130) {
    return {
      x: centerX,
      right: Math.max(edgeMargin, vw - rect.right),
      y,
      placement,
      align: 'right',
    };
  }

  // Left-edge targets anchor left-aligned so tooltips never clip off the left edge.
  if (centerX < 130) {
    return {
      x: Math.max(edgeMargin, rect.left),
      y,
      placement,
      align: 'left',
    };
  }

  return {
    x: centerX,
    y,
    placement,
    align: 'center',
  };
}

/**
 * Single root-mounted portaled hover/focus tooltip overlay for all standardized UI primitives
 * (`Button`, `Chip`, `Badge`, `Tabs`, `SegmentedControl`, `ThemedText`) as well as any
 * horizontally truncated text node on Web. Renders above `overflow: hidden` and scroll
 * containers with zero per-item hook overhead. No-op on native iOS/Android.
 */
export default function GlobalUiTooltip() {
  useSyncExternalStore(subscribeActiveTheme, getActiveThemeSnapshot, getActiveThemeSnapshot);
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  const [nudgeX, setNudgeX] = useState<number>(0);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const currentTargetRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !active || !tooltipRef.current || typeof window === 'undefined') {
      setNudgeX(0);
      return;
    }
    const el = tooltipRef.current;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    let delta = 0;
    if (rect.right > window.innerWidth - pad) {
      delta = window.innerWidth - pad - rect.right;
    } else if (rect.left < pad) {
      delta = pad - rect.left;
    }
    setNudgeX(Math.abs(delta) > 0.5 ? Math.round(delta) : 0);
  }, [active]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }

    const restoreStashedTitle = (el: HTMLElement | null) => {
      if (!el) return;
      const stashed = el.getAttribute('data-stashed-title');
      if (stashed !== null) {
        el.setAttribute('title', stashed);
        el.removeAttribute('data-stashed-title');
      }
    };

    const clearPending = () => {
      if (showTimerRef.current !== null) {
        clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };

    const hideTooltip = () => {
      clearPending();
      restoreStashedTitle(currentTargetRef.current);
      currentTargetRef.current = null;
      setActive(null);
    };

    const findTooltipHost = (rawTarget: EventTarget | null): HTMLElement | null => {
      if (!(rawTarget instanceof Element)) return null;

      const explicitHost = rawTarget.closest<HTMLElement>('[data-ui-tooltip]');
      if (explicitHost) {
        const text = explicitHost.getAttribute('data-ui-tooltip')?.trim();
        if (text) return explicitHost;
      }

      // Fallback: walk up a few ancestors so ANY single-line truncated text node gets a hover tooltip
      let cursor: HTMLElement | null = rawTarget instanceof HTMLElement ? rawTarget : rawTarget.parentElement;
      let depth = 0;
      while (cursor && depth < 4) {
        if (hasSingleLineTruncationStyle(cursor) && isNodeHorizontallyClipped(cursor)) {
          const fallbackText = (
            cursor.getAttribute('title') ||
            cursor.getAttribute('data-stashed-title') ||
            cursor.innerText ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim();
          if (fallbackText) return cursor;
        }
        cursor = cursor.parentElement;
        depth += 1;
      }

      return null;
    };

    const resolveHostTooltipText = (host: HTMLElement): string => {
      const explicit = host.getAttribute('data-ui-tooltip')?.trim();
      if (explicit) return explicit;
      return (
        host.getAttribute('title') ||
        host.getAttribute('data-stashed-title') ||
        host.innerText ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
    };

    const activateFor = (host: HTMLElement, immediate: boolean) => {
      const text = resolveHostTooltipText(host);
      if (!text || !shouldDisplayTooltip(host, text)) {
        if (currentTargetRef.current && currentTargetRef.current !== host) {
          hideTooltip();
        }
        return;
      }

      if (currentTargetRef.current === host) {
        return;
      }

      clearPending();
      restoreStashedTitle(currentTargetRef.current);
      currentTargetRef.current = host;

      // Stash native `title` while hovered so the OS does not render a duplicate browser tooltip
      const nativeTitle = host.getAttribute('title');
      if (nativeTitle !== null) {
        host.setAttribute('data-stashed-title', nativeTitle);
        host.removeAttribute('title');
      }

      const show = () => {
        if (currentTargetRef.current !== host || !host.isConnected) return;
        const pos = computeTooltipPosition(host);
        setActive({ text, ...pos });
      };

      if (immediate) {
        show();
      } else {
        showTimerRef.current = setTimeout(show, 120);
      }
    };

    const onPointerOver = (event: PointerEvent) => {
      const host = findTooltipHost(event.target);
      if (!host) {
        if (currentTargetRef.current) hideTooltip();
        return;
      }
      activateFor(host, false);
    };

    const onPointerOut = (event: PointerEvent) => {
      const current = currentTargetRef.current;
      if (!current) return;
      const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (next && current.contains(next)) return;
      const nextHost = findTooltipHost(event.relatedTarget);
      if (nextHost && nextHost !== current) {
        activateFor(nextHost, true);
        return;
      }
      hideTooltip();
    };

    const onFocusIn = (event: FocusEvent) => {
      const host = findTooltipHost(event.target);
      if (host) activateFor(host, false);
    };

    const onFocusOut = () => {
      hideTooltip();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        hideTooltip();
      }
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', hideTooltip, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('resize', hideTooltip);

    return () => {
      hideTooltip();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', hideTooltip, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', hideTooltip, true);
      window.removeEventListener('resize', hideTooltip);
    };
  }, []);

  if (Platform.OS !== 'web' || !active || typeof document === 'undefined') {
    return null;
  }

  const createPortal = getPortal();
  if (!createPortal || !document.body) {
    return null;
  }

  const tooltipFont = applyFontFamily({ fontWeight: '500' });

  const horizontalPositionStyle: React.CSSProperties =
    active.align === 'right'
      ? { right: `${Math.max(12, (active.right ?? 12) - nudgeX)}px`, left: 'auto' }
      : { left: `${active.x + nudgeX}px`, right: 'auto' };

  const transformValue =
    active.placement === 'right'
      ? 'translateY(-50%)'
      : active.align === 'center'
        ? active.placement === 'top'
          ? 'translate(-50%, -100%)'
          : 'translate(-50%, 0)'
        : active.placement === 'top'
          ? 'translateY(-100%)'
          : 'none';

  const tooltipElement = React.createElement(
    'div',
    {
      ref: tooltipRef,
      role: 'tooltip',
      'data-slot': 'ui-tooltip',
      style: {
        position: 'fixed',
        ...horizontalPositionStyle,
        top: `${active.y}px`,
        transform: transformValue,
        pointerEvents: 'none',
        zIndex: 999998,
        width: 'max-content',
        maxWidth: 'min(280px, calc(100vw - 24px))',
        padding: `${theme.spacing.xs + 2}px ${theme.spacing.sm + 2}px`,
        borderRadius: `${theme.radii.md}px`,
        backgroundColor: theme.colors.tooltipBg,
        color: theme.colors.tooltipText,
        border: `${theme.sizes.borderWidth}px solid ${theme.colors.tooltipBorder}`,
        fontSize: `${theme.fontSizes.xs}px`,
        fontFamily: tooltipFont.fontFamily,
        fontWeight: tooltipFont.fontWeight ?? 500,
        lineHeight: '1.35',
        letterSpacing: '-0.005em',
        WebkitFontSmoothing: 'antialiased',
        MozOsxFontSmoothing: 'grayscale',
        whiteSpace: 'normal',
        overflowWrap: 'break-word',
        boxShadow: (theme.shadows.md as unknown as { boxShadow?: string }).boxShadow,
      },
    },
    active.text,
  );

  return createPortal(tooltipElement, document.body);
}
