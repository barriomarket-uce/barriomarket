import { useEffect, useState } from 'react';
import { SECTIONS } from '../shop/catalog';

/** Distance from the top at which a section is the current one: below the navigation and the tabs */
const LINE = 140;

/** Id of the section of the menu that is being read, for its tab. */
export function useSectionInView(): string | undefined {
  const [current, setCurrent] = useState(SECTIONS[0]?.id);
  useEffect(() => {
    const update = () => {
      const page = document.documentElement;
      // The last one may be too short to reach the line
      const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= page.scrollHeight - 2;
      const started = SECTIONS.filter(({ id }) => atEnd || (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= LINE);
      setCurrent((started.at(-1) ?? SECTIONS[0])?.id);
    };
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return current;
}
