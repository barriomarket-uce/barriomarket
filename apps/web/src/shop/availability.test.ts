import { expect, test, vi } from 'vitest';
import { NetworkError } from '../api/errors';
import type { UnitsLeft } from '../inventory/inventory-api';
import { Availability, unitsLeftOf } from './availability';

const STORE = '15af634e-0c92-4945-ae39-30f197739a34';
const ask = vi.fn<(tenantId: string) => Promise<UnitsLeft>>();

test('what is left: none, a few, or unknown, which stops nobody', async () => {
  ask.mockResolvedValue(new Map([['A', 0], ['B', 3], ['C', undefined]]));
  const availability = new Availability(ask);
  const left = (sku: string) => unitsLeftOf(availability.getState(), STORE, sku);
  expect(left('A')).toBeUndefined();
  await availability.read(STORE);
  expect(['A', 'B', 'C', 'NOT-REGISTERED'].map(left)).toEqual([0, 3, undefined, 0]);
  expect(unitsLeftOf(availability.getState(), undefined, 'A')).toBeUndefined();

  // Old units would stop a purchase that the server accepts
  ask.mockRejectedValue(new NetworkError());
  await availability.read(STORE, 0);
  expect(['A', 'B', 'NOT-REGISTERED'].map(left)).toEqual([undefined, undefined, undefined]);
});

test('two that need it at once share a request, and a recent one is enough', async () => {
  ask.mockReset().mockResolvedValue(new Map());
  const availability = new Availability(ask);
  await Promise.all([availability.read(STORE, 0), availability.read(STORE, 0)]);
  await availability.read(STORE);
  expect(ask).toHaveBeenCalledTimes(1);
  await availability.read(STORE, 0);
  expect(ask).toHaveBeenCalledTimes(2);
});
