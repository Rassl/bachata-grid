import { useEffect, useState } from 'react';

/** Subscribes to a media query, so layout-dependent copy and defaults follow it. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export const TOUCH_QUERY = '(pointer: coarse)';
export const NARROW_QUERY = '(max-width: 700px)';
