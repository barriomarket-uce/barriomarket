import { useEffect, useEffectEvent } from 'react';
import { documentVisibility } from '../state/poller';
import { useObservable } from '../state/use-observable';
import type { Menu, Store } from './catalog';
import { type Catalog, findStore, FRESH_MS, menuIn, type Reading, type StoreLookup } from './catalog-reader';

/** When the screen opens, or its subject changes, and when the user comes back to the tab. */
export function useReads(subject: string | undefined, onOpen: () => void, onReturn: () => void = onOpen): void {
  const opened = useEffectEvent(onOpen);
  const returned = useEffectEvent(onReturn);
  useEffect(() => {
    if (subject === undefined) return;
    opened();
    return documentVisibility.subscribe(() => {
      if (!documentVisibility.isHidden()) returned();
    });
  }, [subject]);
}

export function useStores(catalog: Catalog): Reading<readonly Store[]> {
  useReads('stores', () => void catalog.readStores());
  return useObservable(catalog).stores;
}

/** Without a slug it reads nothing. revalidate: opening the screen always reads, for the prices to be the ones of now. */
export function useMenu(catalog: Catalog, slug: string | undefined, revalidate = false): Reading<Menu> {
  const read = (maxAgeMs: number) => {
    if (slug !== undefined) void catalog.readMenu(slug, maxAgeMs);
  };
  useReads(
    slug,
    () => read(revalidate ? 0 : FRESH_MS),
    () => read(FRESH_MS),
  );
  return menuIn(useObservable(catalog), slug ?? '');
}

/** Finds the store of an order or of a merchant, that only have its tenant. With Infinity, a list that was read is enough. */
export function useStoreLookup(catalog: Catalog, maxAgeMs = FRESH_MS): (tenantId: string | undefined) => StoreLookup {
  useReads('stores', () => void catalog.readStores(maxAgeMs));
  const state = useObservable(catalog);
  return (tenantId) => findStore(state, tenantId);
}
