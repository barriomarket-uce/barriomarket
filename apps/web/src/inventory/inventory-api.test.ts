import { expect, test, vi } from 'vitest';
import { InvalidStockError, InventoryApi, parseLevel, parseUnitsLeft } from './inventory-api';
import { levelJson } from './testing';

const at = (updatedAt: string) => parseLevel(levelJson({ updatedAt })).updatedAt;

test('two dates are compared with all their digits, whatever the ones that the server writes', () => {
  // A Date sees the first two as the same moment
  expect(new Date('2027-01-01T12:03:57.155229Z').getTime()).toBe(new Date('2027-01-01T12:03:57.155230Z').getTime());
  const inOrder = ['2027-01-01T12:03:57Z', '2027-01-01T12:03:57.155Z', '2027-01-01T12:03:57.155229Z', '2027-01-01T12:03:57.155230Z', '2027-01-01T12:03:58Z'];
  expect([...inOrder].reverse().map(at).sort()).toEqual(inOrder.map(at));
  expect(at('2027-01-01T12:03:57.155Z')).toBe(at('2027-01-01T12:03:57.155000Z'));
});

test.each([{ available: -1 }, { available: 1.5 }, { reserved: '2' }, { soldOut: undefined }, { updatedAt: 'yesterday' }, { updatedAt: '2027-01-01T12:03:57-05:00' }, { sku: '' }])(
  'a stock with %o is not one',
  (changes) => expect(() => parseLevel(levelJson(changes))).toThrow(InvalidStockError),
);

test('what is left for a customer: none, a few, or more than that', () => {
  const units = parseUnitsLeft({ items: [{ sku: 'A', unitsLeft: 0 }, { sku: 'B', unitsLeft: 3 }, { sku: 'C' }] });
  expect([...units]).toEqual([['A', 0], ['B', 3], ['C', undefined]]);
  for (const body of [undefined, {}, { items: [{ sku: 'A', unitsLeft: 'few' }] }, { items: [{}] }]) {
    expect(() => parseUnitsLeft(body)).toThrow(InvalidStockError);
  }
});

test('each request, as the API expects it', async () => {
  const request = vi.fn(async () => Response.json(levelJson()));
  const api = new InventoryApi({ request });
  await api.setAvailable('SKU A/1', 20, 12);
  await api.setSoldOut('SKU-PAN', true);
  expect(request.mock.calls).toMatchObject([
    ['/api/v1/inventory/SKU%20A%2F1', { method: 'PUT', body: '{"available":20,"expectedAvailable":12}' }],
    ['/api/v1/inventory/SKU-PAN/sold-out', { method: 'PUT', body: '{"soldOut":true}' }],
  ]);
  await expect(api.unitsLeft('../../orders')).rejects.toThrow(InvalidStockError);
  expect(request).toHaveBeenCalledTimes(2);
});
