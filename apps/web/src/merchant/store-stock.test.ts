import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError, NetworkError } from '../api/errors';
import { parseLevel, type StockLevel } from '../inventory/inventory-api';
import { levelJson } from '../inventory/testing';
import { StoreStock } from './store-stock';

const SKU = 'SKU-PAN-YUCA';
const level = (available: number, second: number, more: Record<string, unknown> = {}) =>
  parseLevel(levelJson({ available, updatedAt: `2027-01-01T12:00:0${second}Z`, ...more }));
const unavailable = () => new HttpError(503, 2_000, undefined, { code: 'INVENTORY_UNAVAILABLE' });
const changed = (available: number) => new HttpError(409, undefined, undefined, { code: 'STOCK_CHANGED', available });

const api = {
  stock: vi.fn<() => Promise<StockLevel[]>>(),
  setAvailable: vi.fn<(sku: string, available: number, expected: number) => Promise<StockLevel>>(),
  setSoldOut: vi.fn<(sku: string, soldOut: boolean) => Promise<StockLevel>>(),
};
let stock: StoreStock;
const change = () => stock.getState().changes.get(SKU);
const units = () => stock.getState().levels.get(SKU)?.available;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  Object.values(api).forEach((method) => method.mockReset());
  api.stock.mockResolvedValue([level(10, 1)]);
  stock = new StoreStock(api, { isHidden: () => false, subscribe: () => () => undefined });
  await stock.read();
});

afterEach(() => {
  stock.stop();
  vi.useRealTimers();
});

describe('between two answers', () => {
  test('an old read that arrives after a change does not undo it', async () => {
    let arrive: (levels: StockLevel[]) => void = () => undefined;
    api.stock.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    const reading = stock.read();
    api.setAvailable.mockResolvedValue(level(20, 2));
    expect(await stock.setAvailable(SKU, 20, 10)).toBe(true);
    arrive([level(10, 1)]);
    await reading;
    expect(units()).toBe(20);
  });

  test('a microsecond is enough', async () => {
    api.stock.mockResolvedValue([level(11, 0, { updatedAt: '2027-01-01T12:00:05.000002Z' })]);
    await stock.read();
    api.stock.mockResolvedValue([level(12, 0, { updatedAt: '2027-01-01T12:00:05.000001Z' })]);
    await stock.read();
    expect(units()).toBe(11);
  });

  test('with the same date, the one of the last request stays, also if it arrives first', async () => {
    const arrive: ((levels: StockLevel[]) => void)[] = [];
    api.stock.mockImplementation(() => new Promise((resolve) => arrive.push(resolve)));
    const reads = [stock.read(), stock.read()];
    arrive[1]?.([level(7, 5)]);
    arrive[0]?.([level(8, 5)]);
    await Promise.all(reads);
    expect(units()).toBe(7);
    api.stock.mockResolvedValue([level(9, 5)]);
    await stock.read();
    expect(units()).toBe(9);
  });

  test('a product that a read does not have yet stays', async () => {
    api.setAvailable.mockResolvedValue(level(3, 2, { sku: 'SKU-NEW' }));
    await stock.setAvailable('SKU-NEW', 3, 0);
    await stock.read();
    expect(stock.getState().levels.get('SKU-NEW')?.available).toBe(3);
  });
});

test('it is read every 15 s while the screen is open, and keeps what it had when a read fails', async () => {
  stock.start();
  await pass(15_000);
  expect(api.stock).toHaveBeenCalledTimes(3);
  api.stock.mockRejectedValue(new NetworkError());
  await pass(15_000);
  expect(stock.getState()).toMatchObject({ status: 'ready', stale: true });
  expect(units()).toBe(10);
  stock.stop();
  await pass(60_000);
  expect(api.stock).toHaveBeenCalledTimes(4);
});

describe('a change', () => {
  test('is sent once, with what the owner saw, and another one waits for it', async () => {
    let answer: (saved: StockLevel) => void = () => undefined;
    api.setAvailable.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const saving = stock.setAvailable(SKU, 20, 10);
    expect(change()?.step).toBe('saving');
    expect(await stock.setAvailable(SKU, 30, 10)).toBe(false);
    expect(await stock.setSoldOut(SKU, true)).toBe(false);
    answer(level(20, 2));
    expect(await saving).toBe(true);
    expect(change()).toBeUndefined();
    expect(api.setAvailable.mock.calls).toEqual([[SKU, 20, 10]]);
    expect(api.setSoldOut).not.toHaveBeenCalled();
  });

  test('of other units than the expected ones fails with the ones of now, and the stock is read', async () => {
    api.setAvailable.mockRejectedValue(changed(8));
    api.stock.mockResolvedValue([level(8, 2)]);
    expect(await stock.setAvailable(SKU, 20, 10)).toBe(false);
    expect(change()).toMatchObject({ step: 'failed', reason: 'changed', now: 8 });
    expect(units()).toBe(8);
    stock.dismiss(SKU);
    expect(change()).toBeUndefined();
  });

  test('that finds the units that it wanted is done', async () => {
    api.setAvailable.mockRejectedValue(changed(20));
    api.stock.mockResolvedValue([level(20, 2)]);
    expect(await stock.setAvailable(SKU, 20, 10)).toBe(true);
    expect(change()).toBeUndefined();
  });

  test.each([
    [new ForbiddenError(), 'forbidden'],
    [new HttpError(429), 'refused'],
    [new HttpError(404, undefined, undefined, { code: 'STOCK_NOT_REGISTERED' }), 'not-registered'],
  ])('refused with %s was not done: nothing has to be read', async (error, reason) => {
    api.setSoldOut.mockRejectedValue(error);
    expect(await stock.setSoldOut(SKU, true)).toBe(false);
    expect(change()).toMatchObject({ step: 'failed', reason });
    expect(api.stock).toHaveBeenCalledTimes(1);
  });
});

describe.each([
  ['a 503', unavailable],
  ['no network', () => new NetworkError()],
  ['an answer that cannot be read', () => new SyntaxError()],
])('after %s nobody knows if it was saved', (_, failure) => {
  beforeEach(() => {
    api.setAvailable.mockRejectedValue(failure());
  });

  test('it waits 2 s, reads, and nothing is sent again', async () => {
    const saving = stock.setAvailable(SKU, 20, 10);
    await pass(1_900);
    expect(change()?.step).toBe('checking');
    expect(api.stock).toHaveBeenCalledTimes(1);
    api.stock.mockResolvedValue([level(20, 2)]);
    await pass(200);
    expect(await saving).toBe(true);
    expect(change()).toBeUndefined();
    expect(api.setAvailable).toHaveBeenCalledTimes(1);
  });

  test('if the stock is another one, it says how much there is', async () => {
    const saving = stock.setAvailable(SKU, 20, 10);
    await pass(2_100);
    expect(await saving).toBe(false);
    expect(change()).toMatchObject({ step: 'failed', reason: 'not-seen', now: 10 });
  });

  test('if it cannot be read either, it stays blocked until a read works', async () => {
    api.stock.mockRejectedValue(unavailable());
    const saving = stock.setAvailable(SKU, 20, 10);
    await pass(2_100);
    expect(change()?.step).toBe('unchecked');
    expect(await stock.setAvailable(SKU, 30, 10)).toBe(false);
    stock.dismiss(SKU);
    await stock.review(SKU);
    expect(change()?.step).toBe('unchecked');
    api.stock.mockResolvedValue([level(20, 2)]);
    await stock.review(SKU);
    expect(await saving).toBe(true);
    expect(api.setAvailable).toHaveBeenCalledTimes(1);
  });
});

test('a read from before the wait ended does not tell the result; a later periodic one does', async () => {
  stock.start();
  await pass(0);
  api.setSoldOut.mockRejectedValue(unavailable());
  let arrive: (levels: StockLevel[]) => void = () => undefined;
  // The periodic read starts 1 s after the change, and answers once the wait is over
  await pass(14_000);
  const saving = stock.setSoldOut(SKU, true);
  api.stock.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve))).mockRejectedValueOnce(unavailable());
  await pass(2_100);
  expect(change()?.step).toBe('unchecked');
  arrive([level(10, 1)]);
  await pass(0);
  expect(change()?.step).toBe('unchecked');
  api.stock.mockResolvedValue([level(10, 2, { soldOut: true })]);
  await pass(15_000);
  expect(await saving).toBe(true);
});
