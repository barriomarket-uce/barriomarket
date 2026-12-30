import { useEffect, useEffectEvent, useState } from 'react';

/** Distance from the top at which a section is the current one: below the navigation and the tabs */
const LINE = 140;

/** Which of these elements is being read, for the tab of its section. */
export function useSectionInView(ids: readonly string[]): string | undefined {
  const [current, setCurrent] = useState<string>();
  const update = useEffectEvent(() => {
    const page = document.documentElement;
    // The last one may be too short to reach the line
    const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= page.scrollHeight - 2;
    setCurrent(ids.findLast((id) => atEnd || (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= LINE));
  });
  useEffect(() => {
    const listener = () => update();
    window.addEventListener('scroll', listener, { passive: true });
    return () => window.removeEventListener('scroll', listener);
  }, []);
  // The menu can change while it is on the screen
  return current !== undefined && ids.includes(current) ? current : ids[0];
}
