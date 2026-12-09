import { describe, expect, it } from 'bun:test';
import { computePopoverLayout, computeSpotlightRect } from '../src/core/placement';

describe('computeSpotlightRect', () => {
  it('expands target rect by padding and clamps to viewport', () => {
    const rect = computeSpotlightRect(
      { x: 4, y: 6, width: 100, height: 40 },
      10,
      { width: 360, height: 640 },
    );

    expect(rect).toEqual({
      x: 0,
      y: 0,
      width: 114,
      height: 56,
    });
  });

  it('clamps right and bottom edges inside viewport', () => {
    const rect = computeSpotlightRect(
      { x: 300, y: 600, width: 80, height: 50 },
      8,
      { width: 360, height: 640 },
    );

    expect(rect.x).toBe(292);
    expect(rect.y).toBe(592);
    expect(rect.x + rect.width).toBe(360);
    expect(rect.y + rect.height).toBe(640);
  });
});

describe('computePopoverLayout', () => {
  const popover = { width: 320, height: 180 };

  it('centers when spotlightRect is null or placement is center', () => {
    const layout = computePopoverLayout(
      null,
      { width: 1440, height: 900 },
      popover,
      'auto',
    );
    expect(layout.resolvedPlacement).toBe('center');
    expect(layout.arrowSide).toBe('none');
    expect(layout.left).toBe(560);
    expect(layout.top).toBe(360);
  });

  it('places below target when space is available on desktop', () => {
    const spotlight = { x: 400, y: 120, width: 200, height: 48 };
    const layout = computePopoverLayout(
      spotlight,
      { width: 1440, height: 900 },
      popover,
      'auto',
    );
    expect(layout.resolvedPlacement).toBe('bottom');
    expect(layout.arrowSide).toBe('top');
    expect(layout.top).toBe(120 + 48 + 14);
    expect(layout.left).toBe(400 + 100 - 160);
  });

  it('flips to top when target is near the bottom of mobile viewport', () => {
    const spotlight = { x: 20, y: 540, width: 320, height: 48 };
    const layout = computePopoverLayout(
      spotlight,
      { width: 360, height: 640 },
      { width: 320, height: 180 },
      'auto',
    );
    expect(layout.resolvedPlacement).toBe('top');
    expect(layout.arrowSide).toBe('bottom');
    expect(layout.top).toBe(540 - 14 - 180);
  });

  it('places to the right of a tall left sidebar when requested', () => {
    const spotlight = { x: 0, y: 80, width: 240, height: 700 };
    const layout = computePopoverLayout(
      spotlight,
      { width: 1440, height: 900 },
      popover,
      'right',
    );
    expect(layout.resolvedPlacement).toBe('right');
    expect(layout.arrowSide).toBe('left');
    expect(layout.left).toBe(254);
  });

  it('respects safe-area insets and clamps horizontal edges on narrow mobile', () => {
    const spotlight = { x: 280, y: 100, width: 70, height: 40 };
    const layout = computePopoverLayout(
      spotlight,
      { width: 360, height: 640 },
      { width: 328, height: 180 },
      'bottom',
      { top: 44, right: 0, bottom: 34, left: 0 },
    );
    expect(layout.left).toBe(16);
    expect(layout.top).toBe(154);
    expect(layout.arrowOffset).toBeGreaterThanOrEqual(26);
    expect(layout.arrowOffset).toBeLessThanOrEqual(328 - 26);
  });
});
