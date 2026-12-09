export interface WavyArcPathParams {
  size: number;
  fraction: number;
  phase?: number;
  waveCount?: number;
  amplitude?: number;
  strokeWidth?: number;
}

const DEFAULT_STROKE_WIDTH = 3.5;
const DEFAULT_WAVE_COUNT = 10;

/**
 * Builds an SVG path for a Material 3 Expressive / Google Play-style sine-wave circular arc
 * starting at 12 o'clock and sweeping clockwise by `fraction * 2π`.
 */
export function buildWavyArcPath({
  size,
  fraction,
  phase = 0,
  waveCount = DEFAULT_WAVE_COUNT,
  amplitude = Math.max(1.5, Math.min(2.6, size * 0.038)),
  strokeWidth = DEFAULT_STROKE_WIDTH,
}: WavyArcPathParams): string {
  const clamped = Math.min(1, Math.max(0, fraction));
  if (clamped <= 0 || size <= 0) return '';

  const center = size / 2;
  const baseRadius = Math.max(4, center - strokeWidth / 2 - amplitude - 1);
  const sweep = clamped * Math.PI * 2;
  const isFullCircle = clamped >= 0.995;
  const steps = Math.max(24, Math.round(clamped * 120));
  const points: string[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = -Math.PI / 2 + t * sweep;
    const envelope = isFullCircle
      ? 1
      : Math.sin(Math.min(1, t * 8) * (Math.PI / 2)) *
        Math.sin(Math.min(1, (1 - t) * 8) * (Math.PI / 2));
    const r = baseRadius + amplitude * envelope * Math.sin(waveCount * angle - phase);
    const x = center + r * Math.cos(angle);
    const y = center + r * Math.sin(angle);
    points.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
  }

  return `M ${points.join(' L ')}${isFullCircle ? ' Z' : ''}`;
}
