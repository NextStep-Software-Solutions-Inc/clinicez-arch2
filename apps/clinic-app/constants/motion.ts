import { Platform } from 'react-native';

/**
 * ClinicEZ Motion Tokens
 *
 * Subtle, purposeful micro-interactions calibrated for clinical workstations:
 * fast enough never to slow down triage/charting, smooth enough to eliminate abrupt snapping.
 * Automatically respects `prefers-reduced-motion: reduce` on Web.
 */

export const motionDurations = {
  instant: 90,
  fast: 130,
  base: 180,
  sidebar: 200,
  modalEnter: 180,
  modalExit: 130,
  drawer: 200,
} as const;

export const motionEasings = {
  /** Smooth deceleration curve for entrances, drawers, modals, and sidebar width. */
  out: 'cubic-bezier(0.16, 1, 0.3, 1)',
  /** Standard balanced curve for hover/press/color/width state changes. */
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  /** Crisp exit curve for dismissals. */
  in: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

export function prefersReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Returns a cross-platform safe web CSS transition object (empty on Native).
 */
export function webTransition(
  properties: string | string[],
  durationMs: number = motionDurations.fast,
  easing: string = motionEasings.standard
): Record<string, unknown> {
  if (Platform.OS !== 'web') return {};
  const propList = Array.isArray(properties) ? properties : [properties];
  return {
    transition: propList.map((p) => `${p} ${durationMs}ms ${easing}`).join(', '),
  };
}
