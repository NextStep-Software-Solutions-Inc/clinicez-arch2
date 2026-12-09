import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildWavyArcPath } from '../components/sharing/countdownWavePath';

describe('CountdownRing Material 3 sine-wave circular progress', () => {
  test('returns empty string for zero or negative fractions and sizes', () => {
    expect(buildWavyArcPath({ size: 52, fraction: 0 })).toBe('');
    expect(buildWavyArcPath({ size: 52, fraction: -0.2 })).toBe('');
    expect(buildWavyArcPath({ size: 0, fraction: 0.5 })).toBe('');
  });

  test('generates an open wavy arc path for partial fractions and a closed loop for full fraction', () => {
    const halfPath = buildWavyArcPath({ size: 52, fraction: 0.5, phase: 0 });
    expect(halfPath.startsWith('M ')).toBe(true);
    expect(halfPath.includes(' L ')).toBe(true);
    expect(halfPath.endsWith(' Z')).toBe(false);

    const fullPath = buildWavyArcPath({ size: 52, fraction: 1, phase: 0 });
    expect(fullPath.startsWith('M ')).toBe(true);
    expect(fullPath.endsWith(' Z')).toBe(true);
  });

  test('phase offset animates wave vertices cleanly around the ring bounds', () => {
    const path0 = buildWavyArcPath({ size: 52, fraction: 0.75, phase: 0 });
    const path1 = buildWavyArcPath({ size: 52, fraction: 0.75, phase: Math.PI / 2 });
    expect(path0).not.toBe(path1);

    // All coordinates stay inside the SVG viewport box [0, 52]
    const coords = path0
      .replace(/^M /, '')
      .replace(/ Z$/, '')
      .split(' L ')
      .flatMap((pair) => pair.split(' ').map(Number));
    for (const value of coords) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(52);
    }
  });

  test('CountdownRing.tsx uses SVG Path instead of deprecated SVG transform-origin/rotation props', () => {
    const src = readFileSync(
      resolve(import.meta.dir, '../components/sharing/CountdownRing.tsx'),
      'utf8',
    );
    expect(src).toContain('buildWavyArcPath');
    expect(src).toContain('<Path');
    expect(src).not.toContain('originX=');
    expect(src).not.toContain('originY=');
    expect(src).not.toContain('rotation={-90}');
  });
});
