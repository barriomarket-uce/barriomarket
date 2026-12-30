import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { documents, ESPIGA } from '../../test/support/documents.js';
import { MemoryCache } from '../../test/support/memory-cache.js';
import { findProduct, type PublishedDocuments } from '../domain/catalog.js';
import type { ReadResult } from '../ports/catalog-monitor.js';
import { CatalogReader, CatalogUnavailableError } from './catalog-reader.js';

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('catalog reader', () => {
  let cache: MemoryCache;
  let results: ReadResult[];
  let reader: CatalogReader;
  /** Reads of the source that have not finished. */
  let pending: { finish(price?: string): void; fail(): void }[];
  let reads: number;

  beforeEach(() => {
    cache = new MemoryCache();
    results = [];
    pending = [];
    reads = 0;
    const load = () => {
      reads += 1;
      return new Promise<PublishedDocuments>((resolve, reject) => {
        pending.push({ finish: (price) => resolve(documents(price)), fail: () => reject(new Error('strapi')) });
      });
    };
    const monitor = { read: (result: ReadResult) => void results.push(result), dependency: () => undefined };
    reader = new CatalogReader({ load, photo: async () => null }, cache, monitor, 20);
  });
  afterEach(() => reader.close());

  const price = async () => {
    const espiga = await reader.store(() => ESPIGA);
    return espiga && findProduct(espiga, 'SKU-PAN')?.product.price;
  };
  const next = async () => {
    while (pending.length === 0) await settled();
    return pending.shift() as (typeof pending)[number];
  };
  const fill = async (value?: string) => {
    const answer = price();
    (await next()).finish(value);
    expect(await answer).toBe(value ?? '1.00');
  };

  test('reads the source once, and then the cache', async () => {
    await fill();
    expect(await price()).toBe('1.00');
    expect((await reader.index()).stores).toHaveLength(2);
    expect(reads).toBe(1);
    expect(results).toEqual(['miss', 'hit', 'hit']);
  });

  test('many requests without a copy make one read', async () => {
    const answers = Array.from({ length: 50 }, price);
    (await next()).finish('2.00');
    expect(new Set(await Promise.all(answers))).toEqual(new Set(['2.00']));
    expect(reads).toBe(1);
  });

  test('a read that started before a notice does not save, and nobody joins it afterwards', async () => {
    const before = price();
    const old = await next();
    await reader.invalidate();
    const after = price();
    const fresh = await next();
    fresh.finish('2.00');
    expect(await after).toBe('2.00');
    old.finish('1.00');
    expect(await before).toBe('1.00');
    expect(await price()).toBe('2.00');
    expect(reads).toBe(2);
  });

  test('the same when the old read ends first, and when Redis lost the version', async () => {
    const before = price();
    const old = await next();
    cache.version = null;
    old.finish('1.00');
    await before;
    expect(cache.index).toBeNull();
    const after = price();
    (await next()).finish('2.00');
    expect(await after).toBe('2.00');
  });

  test('a store whose entry was removed is read again', async () => {
    await fill();
    cache.stores.clear();
    await fill('3.00');
    expect(await price()).toBe('3.00');
  });

  test('without the cache: one read in progress and one more for all that arrive during it', async () => {
    cache.down = true;
    const first = price();
    const running = await next();
    const others = Array.from({ length: 30 }, price);
    await settled();
    expect(reads).toBe(1);
    running.finish('1.00');
    expect(await first).toBe('1.00');
    (await next()).finish('2.00');
    expect(new Set(await Promise.all(others))).toEqual(new Set(['2.00']));
    expect(reads).toBe(2);
    expect(new Set(results)).toEqual(new Set(['direct']));
    await fill('4.00');
  });

  test('without the cache, a failure is for all of them, and the next request tries again', async () => {
    cache.down = true;
    const answers = [price(), price()].map((answer) => expect(answer).rejects.toThrow(CatalogUnavailableError));
    (await next()).fail();
    await Promise.all(answers);
    await fill('5.00');
  });

  test('after a failure nobody waits for the source, until it works again', async () => {
    await fill('1.00');
    await reader.invalidate();
    const first = price();
    (await next()).fail();
    expect(await first).toBe('1.00');

    // The next attempt is in progress and does not answer
    const retry = await next();
    const readsBefore = reads;
    for (let i = 0; i < 20; i += 1) expect(await price()).toBe('1.00');
    expect((await reader.index()).stores).toHaveLength(2);
    expect(reads).toBe(readsBefore);
    expect(results.slice(1).every((result) => result === 'stale')).toBe(true);

    retry.finish('2.00');
    await settled();
    expect(await price()).toBe('2.00');
    expect(results.at(-1)).toBe('hit');
    // Back to normal: the next notice makes the request wait for the source
    await reader.invalidate();
    await fill('3.00');
  });

  test('keeps trying by itself while the source fails, and stops when it is closed', async () => {
    const first = price();
    (await next()).fail();
    await expect(first).rejects.toThrow(CatalogUnavailableError);
    (await next()).fail();
    (await next()).fail();
    await settled();
    reader.close();
    const readsBefore = reads;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(reads).toBe(readsBefore);
  });

  test('an old copy: an unknown store does not exist, and a store without its entry is unavailable', async () => {
    await fill();
    await reader.invalidate();
    const first = price();
    (await next()).fail();
    await first;
    expect(await reader.store(() => undefined)).toBeNull();
    cache.stores.clear();
    await expect(price()).rejects.toThrow(CatalogUnavailableError);
    expect(results.at(-1)).toBe('unavailable');
  });

  test('a notice that the cache does not take is an error', async () => {
    cache.down = true;
    await expect(reader.invalidate()).rejects.toThrow('down');
  });
});
