import { describe, test, expect } from 'bun:test';
import {
  createSingleFlightController,
  createLatestRequestController,
} from '../hooks/useSingleFlight';

describe('useSingleFlight / createSingleFlightController', () => {
  test('executes strictly once under a 10-way concurrent rapid double-click burst', async () => {
    const flight = createSingleFlightController();
    let executions = 0;
    const busyStates: boolean[] = [];

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        flight.run(
          async () => {
            executions += 1;
            await new Promise((resolve) => setTimeout(resolve, 25));
            return `ok-${idx}`;
          },
          (busy) => busyStates.push(busy)
        )
      )
    );

    expect(executions).toBe(1);
    expect(results[0]).toBe('ok-0');
    expect(results.slice(1).every((r) => r === undefined)).toBe(true);
    expect(busyStates).toEqual([true, false]);
    expect(flight.isLocked()).toBe(false);
  });

  test('releases the lock cleanly even when the action throws', async () => {
    const flight = createSingleFlightController();

    await expect(
      flight.run(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error('simulated network failure');
      })
    ).rejects.toThrow('simulated network failure');

    expect(flight.isLocked()).toBe(false);

    const retryResult = await flight.run(async () => 'recovered');
    expect(retryResult).toBe('recovered');
  });
});

describe('useLatestRequest / createLatestRequestController', () => {
  test('discards stale out-of-order async responses', async () => {
    const guard = createLatestRequestController();
    const applied: string[] = [];

    const slowFirst = async () => {
      const token = guard.nextToken();
      await new Promise((resolve) => setTimeout(resolve, 35));
      if (guard.isLatest(token)) {
        applied.push('stale-first');
      }
    };

    const fastSecond = async () => {
      const token = guard.nextToken();
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (guard.isLatest(token)) {
        applied.push('fresh-second');
      }
    };

    const p1 = slowFirst();
    const p2 = fastSecond();
    await Promise.all([p1, p2]);

    expect(applied).toEqual(['fresh-second']);
  });

  test('invalidate cancels any in-flight response', () => {
    const guard = createLatestRequestController();
    const token = guard.nextToken();
    expect(guard.isLatest(token)).toBe(true);
    guard.invalidate();
    expect(guard.isLatest(token)).toBe(false);
  });
});
