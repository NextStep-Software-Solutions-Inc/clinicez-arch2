import { Platform } from 'react-native';

/**
 * ClinicEZ Patient App Motion Tokens
 *
 * Calm, GPU-composited durations and easing curves tuned so filtering,
 * collapsible trays, and category transitions feel cohesive without
 * sluggishness or bouncy layout jitter on mobile and desktop.
 */
export const motionDurations = {
  instant: 90,
  fast: 130,
  exit: 110,
  base: 190,
  collapsible: 220,
} as const;

export const motionEasings = {
  out: 'cubic-bezier(0.16, 1, 0.3, 1)',
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

export function prefersReducedMotion(): boolean {
  if (
    Platform.OS !== 'web' ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}
