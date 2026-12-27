import { useEffect } from 'react';

const COUNT = /^\(\d+\) /;

/** "(2) Pedidos · BarrioMarket". Next writes the title of each route after it is shown, so it is watched. */
export function useAlertInTitle(count: number): void {
  useEffect(() => {
    const update = () => {
      const title = `${count > 0 ? `(${count}) ` : ''}${document.title.replace(COUNT, '')}`;
      if (title !== document.title) document.title = title;
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      document.title = document.title.replace(COUNT, '');
    };
  }, [count]);
}
