import { SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import { type Menu, productsOf, type Store } from './catalog';
import type { CatalogApi } from './catalog-api';

/** A copy older than this is read again when a screen needs it. Nothing is read periodically. */
export const FRESH_MS = 30_000;

export type Reading<T> =
  | { status: 'loading' }
  /** There is no copy to show */
  | { status: 'failed' }
  /** The API says that it does not exist */
  | { status: 'missing' }
  /** stale: the last read failed, and this is the copy of before */
  | { status: 'ready'; value: T; stale: boolean };

export interface CatalogState {
  stores: Reading<readonly Store[]>;
  /** By slug */
  menus: Readonly<Record<string, Reading<Menu>>>;
}

/** loading: it may still appear. unknown: the read ended without it. */
export type StoreLookup = { status: 'loading' } | { status: 'unknown' } | { status: 'known'; store: Store };

const LOADING = { status: 'loading' } as const;

export const menuIn = (state: CatalogState, slug: string): Reading<Menu> => state.menus[slug] ?? LOADING;

export function findStore({ stores, menus }: CatalogState, tenantId: string | undefined): StoreLookup {
  if (!tenantId) return { status: 'unknown' };
  const known = [
    ...(stores.status === 'ready' ? stores.value : []),
    ...Object.values(menus).flatMap((menu) => (menu.status === 'ready' ? menu.value.store : [])),
  ];
  const store = known.find((candidate) => candidate.tenantId === tenantId);
  if (store) return { status: 'known', store };
  return { status: stores.status === 'loading' ? 'loading' : 'unknown' };
}

/** What this page knows of the catalog, for every screen: two that need the same share one request. */
export class Catalog extends Observable<CatalogState> {
  private readonly reading = new Map<string, Promise<unknown>>();
  private readonly readAt = new Map<string, number>();
  private readonly names = new Map<string, string>();

  constructor(private readonly api: Pick<CatalogApi, 'stores' | 'menu'>) {
    super({ stores: LOADING, menus: {} });
  }

  /** Reads the list if there is no copy, or if it is that old. With 0 it always asks. */
  readStores(maxAgeMs = FRESH_MS): Promise<Reading<readonly Store[]>> {
    return this.read<readonly Store[]>('stores', maxAgeMs, {
      ask: () => this.api.stores(),
      get: () => this.getState().stores,
      set: (stores) => this.change({ ...this.getState(), stores }),
    });
  }

  /** The same, with the menu of a store. */
  readMenu(slug: string, maxAgeMs = FRESH_MS): Promise<Reading<Menu>> {
    return this.read<Menu>(`menu:${slug}`, maxAgeMs, {
      ask: async () => {
        const menu = await this.api.menu(slug);
        if (menu) for (const { id, name } of productsOf(menu)) this.names.set(id, name);
        return menu;
      },
      get: () => menuIn(this.getState(), slug),
      set: (menu) => this.change({ ...this.getState(), menus: { ...this.getState().menus, [slug]: menu } }),
    });
  }

  /** Also of a product that is not in the menu any more, if this page read it before. */
  nameOf(productId: string): string | undefined {
    return this.names.get(productId);
  }

  private read<T>(
    key: string,
    maxAgeMs: number,
    { ask, get, set }: { ask: () => Promise<T | undefined>; get: () => Reading<T>; set: (reading: Reading<T>) => void },
  ): Promise<Reading<T>> {
    const inProgress = this.reading.get(key);
    if (inProgress) return inProgress as Promise<Reading<T>>;
    const { status } = get();
    if (status === 'ready' && Date.now() - (this.readAt.get(key) ?? 0) < maxAgeMs) return Promise.resolve(get());
    // Only when somebody asks for it: a name that already has its neutral text does not go back to loading
    if (status !== 'ready' && status !== 'loading' && maxAgeMs === 0) set(LOADING);
    const reading = ask()
      .then(
        (value) => {
          this.readAt.set(key, Date.now());
          set(value === undefined ? { status: 'missing' } : { status: 'ready', value, stale: false });
        },
        (error: unknown) => {
          // The sign-in screen is on its way
          if (error instanceof SessionEndedError) return;
          const before = get();
          set(before.status === 'ready' ? { ...before, stale: true } : { status: 'failed' });
        },
      )
      .then(() => {
        this.reading.delete(key);
        return get();
      });
    this.reading.set(key, reading);
    return reading;
  }
}
