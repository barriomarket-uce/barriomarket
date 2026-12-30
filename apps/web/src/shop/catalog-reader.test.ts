import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NetworkError, SessionEndedError } from '../api/errors';
import type { Menu, Store } from './catalog';
import { Catalog, findStore, FRESH_MS, menuIn } from './catalog-reader';
import { aMenu, aStore, COFFEE, EL_VECINO, storeJson, YUCA } from './testing';

const stores = vi.fn<() => Promise<Store[]>>();
const menu = vi.fn<(slug: string) => Promise<Menu | undefined>>();
let catalog: Catalog;
const shown = () => menuIn(catalog.getState(), 'la-espiga');

beforeEach(() => {
  vi.useFakeTimers();
  stores.mockReset().mockResolvedValue([aStore()]);
  menu.mockReset().mockResolvedValue(aMenu());
  catalog = new Catalog({ stores, menu });
});
afterEach(() => void vi.useRealTimers());

test('two screens that need the same share one request, and each menu is another one', async () => {
  const both = [catalog.readMenu('la-espiga'), catalog.readMenu('la-espiga', 0), catalog.readMenu('el-vecino')];
  expect(shown()).toEqual({ status: 'loading' });
  const [first, second] = await Promise.all(both);
  expect(second).toBe(first);
  expect(menu.mock.calls).toEqual([['la-espiga'], ['el-vecino']]);
});

test('a copy is enough for 30 s, and nothing is read by itself', async () => {
  await catalog.readStores();
  await vi.advanceTimersByTimeAsync(FRESH_MS - 1);
  await catalog.readStores();
  expect(stores).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(stores).toHaveBeenCalledTimes(1);
  await catalog.readStores(Infinity);
  expect(stores).toHaveBeenCalledTimes(1);
  await catalog.readStores();
  await catalog.readStores(0);
  expect(stores).toHaveBeenCalledTimes(3);
});

test('reading again keeps what is on the screen, also if it fails', async () => {
  await catalog.readMenu('la-espiga');
  menu.mockRejectedValueOnce(new NetworkError('x'));
  const reading = catalog.readMenu('la-espiga', 0);
  expect(shown()).toMatchObject({ status: 'ready', stale: false });
  expect(await reading).toMatchObject({ status: 'ready', stale: true });
  // The copy is not newer because of a read that failed
  await vi.advanceTimersByTimeAsync(FRESH_MS);
  await catalog.readMenu('la-espiga');
  expect(shown()).toMatchObject({ status: 'ready', stale: false });
});

test('without a copy it fails, and only a retry of the user shows that it is loading', async () => {
  menu.mockRejectedValueOnce(new NetworkError('x')).mockRejectedValueOnce(new NetworkError('x'));
  await catalog.readMenu('la-espiga');
  expect(shown()).toEqual({ status: 'failed' });
  const byItself = catalog.readMenu('la-espiga');
  expect(shown()).toEqual({ status: 'failed' });
  await byItself;
  const retry = catalog.readMenu('la-espiga', 0);
  expect(shown()).toEqual({ status: 'loading' });
  expect(await retry).toMatchObject({ status: 'ready' });
});

test('a store that is gone is missing, although there was a copy', async () => {
  await catalog.readMenu('la-espiga');
  menu.mockResolvedValueOnce(undefined);
  expect(await catalog.readMenu('la-espiga', 0)).toEqual({ status: 'missing' });
});

test('the end of the session is not a failure of the catalog', async () => {
  menu.mockRejectedValueOnce(new SessionEndedError('x'));
  await catalog.readMenu('la-espiga');
  expect(shown()).toEqual({ status: 'loading' });
});

test('remembers the name of a product that is not in the menu any more', async () => {
  await catalog.readMenu('la-espiga');
  menu.mockResolvedValueOnce(aMenu(storeJson(), [YUCA]));
  await catalog.readMenu('la-espiga', 0);
  expect(catalog.nameOf(String(COFFEE['sku']))).toBe('Café pasado');
  expect(catalog.nameOf('SKU-X')).toBeUndefined();
});

test('finds a store by its tenant: loading until the list is read, and then known or unknown', async () => {
  const { tenantId } = aStore();
  const find = (id?: string) => findStore(catalog.getState(), id).status;
  expect([find(tenantId), find(undefined)]).toEqual(['loading', 'unknown']);
  await catalog.readStores();
  expect([find(tenantId), find(EL_VECINO.tenantId)]).toEqual(['known', 'unknown']);

  catalog = new Catalog({ stores, menu });
  stores.mockRejectedValue(new NetworkError('x'));
  await catalog.readStores();
  expect(find(tenantId)).toBe('unknown');
  // Its menu also has it
  await catalog.readMenu('la-espiga');
  expect(find(tenantId)).toBe('known');
});
