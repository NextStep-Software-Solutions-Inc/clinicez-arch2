import type {
  TourPlacement,
  TourSafeInsets,
  TourTargetRect,
  TourViewport,
} from './types';

export interface PopoverSize {
  width: number;
  height: number;
}

export type ResolvedPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';
export type ArrowSide = 'top' | 'bottom' | 'left' | 'right' | 'none';

export interface PopoverLayoutResult {
  left: number;
  top: number;
  resolvedPlacement: ResolvedPlacement;
  arrowSide: ArrowSide;
  arrowOffset: number;
}

export interface ComputePopoverOptions {
  gap?: number;
  margin?: number;
  cardRadius?: number;
}

const DEFAULT_PADDING = 8;
const DEFAULT_GAP = 14;
const DEFAULT_MARGIN = 16;
const DEFAULT_CARD_RADIUS = 14;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Expands a measured target bounding box by `padding` and clamps it inside the viewport.
 */
export function computeSpotlightRect(
  targetRect: TourTargetRect,
  padding: number = DEFAULT_PADDING,
  viewport?: TourViewport,
): TourTargetRect {
  const safePad = Math.max(0, padding);
  const rawX = targetRect.x - safePad;
  const rawY = targetRect.y - safePad;
  const rawW = Math.max(0, targetRect.width) + safePad * 2;
  const rawH = Math.max(0, targetRect.height) + safePad * 2;

  if (!viewport || viewport.width <= 0 || viewport.height <= 0) {
    return {
      x: Math.max(0, rawX),
      y: Math.max(0, rawY),
      width: rawW,
      height: rawH,
    };
  }

  const x = clamp(rawX, 0, viewport.width);
  const y = clamp(rawY, 0, viewport.height);
  const right = clamp(rawX + rawW, 0, viewport.width);
  const bottom = clamp(rawY + rawH, 0, viewport.height);

  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  };
}

/**
 * Computes non-overlapping, viewport-clamped popover coordinates and arrow position
 * around an optional spotlight rectangle.
 */
export function computePopoverLayout(
  spotlightRect: TourTargetRect | null,
  viewport: TourViewport,
  popoverSize: PopoverSize,
  preferredPlacement: TourPlacement = 'auto',
  insets: TourSafeInsets = { top: 0, right: 0, bottom: 0, left: 0 },
  options: ComputePopoverOptions = {},
): PopoverLayoutResult {
  const gap = options.gap ?? DEFAULT_GAP;
  const margin = options.margin ?? DEFAULT_MARGIN;
  const cardRadius = options.cardRadius ?? DEFAULT_CARD_RADIUS;

  const safeLeft = insets.left + margin;
  const safeRight = Math.max(safeLeft, viewport.width - insets.right - margin);
  const safeTop = insets.top + margin;
  const safeBottom = Math.max(safeTop, viewport.height - insets.bottom - margin);

  const maxLeft = Math.max(safeLeft, safeRight - popoverSize.width);
  const maxTop = Math.max(safeTop, safeBottom - popoverSize.height);

  if (!spotlightRect || preferredPlacement === 'center') {
    const centeredLeft = clamp(
      safeLeft + (safeRight - safeLeft - popoverSize.width) / 2,
      safeLeft,
      maxLeft,
    );
    const centeredTop = clamp(
      safeTop + (safeBottom - safeTop - popoverSize.height) / 2,
      safeTop,
      maxTop,
    );
    return {
      left: Math.round(centeredLeft),
      top: Math.round(centeredTop),
      resolvedPlacement: 'center',
      arrowSide: 'none',
      arrowOffset: 0,
    };
  }

  const spotCenterX = spotlightRect.x + spotlightRect.width / 2;
  const spotCenterY = spotlightRect.y + spotlightRect.height / 2;
  const spotBottom = spotlightRect.y + spotlightRect.height;
  const spotRight = spotlightRect.x + spotlightRect.width;

  const availableSpace: Record<'bottom' | 'top' | 'right' | 'left', number> = {
    bottom: safeBottom - (spotBottom + gap),
    top: spotlightRect.y - gap - safeTop,
    right: safeRight - (spotRight + gap),
    left: spotlightRect.x - gap - safeLeft,
  };

  const fits = (side: 'bottom' | 'top' | 'right' | 'left'): boolean => {
    if (side === 'bottom' || side === 'top') {
      return availableSpace[side] >= popoverSize.height;
    }
    return availableSpace[side] >= popoverSize.width;
  };

  const baseOrder: Array<'bottom' | 'top' | 'right' | 'left'> = ['bottom', 'top', 'right', 'left'];
  const orderedCandidates: Array<'bottom' | 'top' | 'right' | 'left'> =
    preferredPlacement !== 'auto'
      ? [preferredPlacement, ...baseOrder.filter((p) => p !== preferredPlacement)]
      : baseOrder;

  let chosen: ResolvedPlacement | null = orderedCandidates.find(fits) ?? null;

  if (!chosen) {
    // Choose the side with the largest positive ratio of available space if at least 60% fits;
    // otherwise fall back to centered placement so the card never covers its target awkwardly.
    let bestSide: 'bottom' | 'top' | 'right' | 'left' = 'bottom';
    let bestRatio = -Infinity;
    for (const side of orderedCandidates) {
      const needed = side === 'bottom' || side === 'top' ? popoverSize.height : popoverSize.width;
      const ratio = needed > 0 ? availableSpace[side] / needed : 0;
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestSide = side;
      }
    }
    chosen = bestRatio >= 0.6 ? bestSide : 'center';
  }

  if (chosen === 'center') {
    const centeredLeft = clamp(
      safeLeft + (safeRight - safeLeft - popoverSize.width) / 2,
      safeLeft,
      maxLeft,
    );
    const centeredTop = clamp(
      safeTop + (safeBottom - safeTop - popoverSize.height) / 2,
      safeTop,
      maxTop,
    );
    return {
      left: Math.round(centeredLeft),
      top: Math.round(centeredTop),
      resolvedPlacement: 'center',
      arrowSide: 'none',
      arrowOffset: 0,
    };
  }

  let left = safeLeft;
  let top = safeTop;
  let arrowSide: ArrowSide = 'none';
  let arrowOffset = 0;

  if (chosen === 'bottom') {
    left = clamp(spotCenterX - popoverSize.width / 2, safeLeft, maxLeft);
    top = clamp(spotBottom + gap, safeTop, maxTop);
    arrowSide = 'top';
    arrowOffset = clamp(spotCenterX - left, cardRadius + 12, Math.max(cardRadius + 12, popoverSize.width - cardRadius - 12));
  } else if (chosen === 'top') {
    left = clamp(spotCenterX - popoverSize.width / 2, safeLeft, maxLeft);
    top = clamp(spotlightRect.y - gap - popoverSize.height, safeTop, maxTop);
    arrowSide = 'bottom';
    arrowOffset = clamp(spotCenterX - left, cardRadius + 12, Math.max(cardRadius + 12, popoverSize.width - cardRadius - 12));
  } else if (chosen === 'right') {
    left = clamp(spotRight + gap, safeLeft, maxLeft);
    top = clamp(spotCenterY - popoverSize.height / 2, safeTop, maxTop);
    arrowSide = 'left';
    arrowOffset = clamp(spotCenterY - top, cardRadius + 12, Math.max(cardRadius + 12, popoverSize.height - cardRadius - 12));
  } else {
    left = clamp(spotlightRect.x - gap - popoverSize.width, safeLeft, maxLeft);
    top = clamp(spotCenterY - popoverSize.height / 2, safeTop, maxTop);
    arrowSide = 'right';
    arrowOffset = clamp(spotCenterY - top, cardRadius + 12, Math.max(cardRadius + 12, popoverSize.height - cardRadius - 12));
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    resolvedPlacement: chosen,
    arrowSide,
    arrowOffset: Math.round(arrowOffset),
  };
}
