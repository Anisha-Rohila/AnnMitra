import { useCallback, useRef } from 'react';

/**
 * Run one async action at a time. A second call while the first is pending is ignored and
 * resolves to `undefined`, so a double click or a repeated Enter cannot send two writes before
 * React re-renders the disabled button.
 * @returns {<T>(action: () => Promise<T>) => Promise<T | undefined>}
 */
export function useSingleFlight() {
  const pending = useRef(false);
  return useCallback(async (action) => {
    if (pending.current) return undefined;
    pending.current = true;
    try {
      return await action();
    } finally {
      pending.current = false;
    }
  }, []);
}
