import { describe, expect, test } from 'vitest';
import { formatAge } from '../ui/dates';
import { filterOf, RANGES, startOf } from './history-filters';
import { MAX_REASON, reasonText, stockReason } from './reasons';

const query = (text: string) => filterOf(new URLSearchParams(text));

describe('history', () => {
  test('the query gives the filters, and what is not one is ignored', () => {
    expect(query('rango=30d&estado=REJECTED')).toMatchObject({ range: { id: '30d' }, status: 'REJECTED' });
    expect(query('')).toEqual({ range: RANGES[1] });
    expect(query('rango=1000d&estado=PREPARING')).toEqual({ range: RANGES[1] });
  });

  test.each([
    // 23:59 and 00:00 in Ecuador
    ['2026-12-27T04:59:59Z', ['2026-12-26T05:00:00.000Z', '2026-12-20T05:00:00.000Z', '2026-11-27T05:00:00.000Z']],
    ['2026-12-27T05:00:00Z', ['2026-12-27T05:00:00.000Z', '2026-12-21T05:00:00.000Z', '2026-11-28T05:00:00.000Z']],
    ['2027-01-01T12:00:00Z', ['2027-01-01T05:00:00.000Z', '2026-12-26T05:00:00.000Z', '2026-12-03T05:00:00.000Z']],
  ])('at %s, today and the last 7 and 30 days start at midnight in Ecuador', (now, starts) => {
    expect(RANGES.map((range) => startOf(range, new Date(now)).toISOString())).toEqual(starts);
  });
});

test('how long ago, also with a device that is behind the server', () => {
  const now = new Date('2026-12-26T17:00:00Z');
  const ago = (seconds: number) => formatAge(new Date(now.getTime() - seconds * 1_000), now);
  expect([-90, 59, 60, 3_599, 3_600, 86_399, 86_400, 172_800].map(ago)).toEqual([
    'hace un momento',
    'hace un momento',
    'hace 1 min',
    'hace 59 min',
    'hace 1 h',
    'hace 23 h',
    'hace 1 día',
    'hace 2 días',
  ]);
});

describe('reasons', () => {
  const choice = { products: [], text: '' };

  test('nothing is sent while something is missing', () => {
    expect(reasonText({ ...choice, id: undefined })).toBeUndefined();
    expect(reasonText({ ...choice, id: 'stock' })).toBeUndefined();
    expect(reasonText({ ...choice, id: 'other', text: ' \n ' })).toBeUndefined();
  });

  test('what the customer reads', () => {
    expect(reasonText({ ...choice, id: 'demand' })).toBe('Mucha demanda');
    expect(reasonText({ ...choice, id: 'other', text: ' Se fue la luz ' })).toBe('Se fue la luz');
    expect(reasonText({ ...choice, id: 'stock', products: ['Pan de yuca'] })).toBe('Sin stock de Pan de yuca');
    expect(reasonText({ ...choice, id: 'stock', products: ['Pan', 'Torta', 'Café'] })).toBe('Sin stock de Pan, Torta y Café');
  });

  test('it never passes the limit of the service', () => {
    expect(reasonText({ ...choice, id: 'other', text: 'x'.repeat(600) })).toHaveLength(MAX_REASON);
    const text = stockReason(Array.from({ length: 40 }, (_, index) => `Producto número ${index}`));
    expect(text.length).toBeLessThanOrEqual(MAX_REASON);
    expect(text).toMatch(/ y \d+ más$/);
    expect(stockReason(['x'.repeat(600)])).toBe('Sin stock de 1 producto');
  });
});
