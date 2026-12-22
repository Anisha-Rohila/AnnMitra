import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * After a client-side navigation (not the first render), move focus to the new page's
 * heading so keyboard and screen reader users start at the top of the new content.
 * @returns {import('react').RefObject<HTMLElement>} attach to the <main> element
 */
export function useFocusOnNavigate() {
  const ref = useRef(null);
  const first = useRef(true);
  const { pathname } = useLocation();
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const heading = ref.current?.querySelector('h1');
    (heading ?? ref.current)?.focus?.();
  }, [pathname]);
  return ref;
}
