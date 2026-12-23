import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSingleFlight } from './useSingleFlight.js';

describe('useSingleFlight', () => {
  it('runs one action at a time and ignores calls while it is pending', async () => {
    const { result } = renderHook(() => useSingleFlight());
    let finish;
    const action = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    let first;
    let second;
    act(() => {
      first = result.current(action);
      second = result.current(action);
    });
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => finish('done'));
    expect(await first).toBe('done');
    expect(await second).toBeUndefined();
  });

  it('allows the next action after success or failure, and passes the error on', async () => {
    const { result } = renderHook(() => useSingleFlight());
    await expect(
      result.current(async () => {
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    await expect(result.current(async () => 2)).resolves.toBe(2);
  });

  it('keeps the same function across renders (stable for effects and props)', () => {
    const { result, rerender } = renderHook(() => useSingleFlight());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
