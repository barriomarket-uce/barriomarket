import { describe, expect, test } from 'vitest';
import { documentProblems, PRODUCT_RULES, STORE_RULES } from './document';
import { isUuid, skuProblem, slugProblem, tenantIdProblem } from './identifiers';
import { locationProblems } from './location';
import { deliveryFeeProblem, priceProblem } from './money';
import { DAYS, minutesOf, scheduleProblems } from './schedule';

const slot = (opensAt: string, closesAt: string) => ({ opensAt, closesAt });
const paths = (problems: { path: string[] }[]) => problems.map(({ path }) => path.join('.'));

describe('money', () => {
  test('a price is greater than 0, with 2 decimals at most', () => {
    for (const valid of [0.01, 0.35, 1, 2.5, '1.50', 99_999_999.99]) expect(priceProblem(valid)).toBeUndefined();
    for (const invalid of [0, -1, 0.001, 1.999, '1.505', 1e-7, 1e21, 100_000_000, Number.NaN, Infinity, 'abc', '1,50', true, {}]) {
      expect(priceProblem(invalid), String(invalid)).toBeDefined();
    }
  });

  test('every amount of 2 decimals is valid', () => {
    for (let cents = 1; cents <= 20_000; cents++) expect(priceProblem(cents / 100)).toBeUndefined();
  });

  test('the delivery can be free, but not negative', () => {
    expect(deliveryFeeProblem(0)).toBeUndefined();
    expect(deliveryFeeProblem(0.9)).toBeUndefined();
    expect(deliveryFeeProblem(-0.01)).toBeDefined();
    expect(deliveryFeeProblem(0.905)).toBeDefined();
  });
});

describe('location', () => {
  test('has the limits of the Earth', () => {
    expect(locationProblems({ lat: -0.18229, lon: -78.47344 }, true)).toEqual([]);
    expect(locationProblems({ lat: 90, lon: -180 }, true)).toEqual([]);
    expect(paths(locationProblems({ lat: 90.01, lon: 180.01 }, true))).toEqual(['lat', 'lon']);
    expect(paths(locationProblems({ lat: 'north', lon: 0 }, true))).toEqual(['lat']);
  });

  test('a missing coordinate is a problem only when it has to be complete', () => {
    expect(locationProblems({ lat: 1 }, false)).toEqual([]);
    expect(paths(locationProblems({ lat: 1 }, true))).toEqual(['lon']);
  });
});

describe('schedule', () => {
  test('24:00 is only a closing time', () => {
    expect(minutesOf('00:00', false)).toBe(0);
    expect(minutesOf('23:59', true)).toBe(1439);
    expect(minutesOf('24:00', true)).toBe(1440);
    for (const text of ['24:00', '7:00', '12:60', '12', '12:00:00', '', null]) expect(minutesOf(text, false)).toBeUndefined();
  });

  test('24 hours, several slots, slots that touch and closed days are valid', () => {
    expect(scheduleProblems(Object.fromEntries(DAYS.map((day) => [day, [slot('00:00', '24:00')]])), true)).toEqual([]);
    expect(scheduleProblems({ monday: [slot('12:00', '16:00'), slot('08:00', '12:00')], sunday: [] }, true)).toEqual([]);
  });

  test('a night past midnight is one slot on each day', () => {
    expect(scheduleProblems({ friday: [slot('22:00', '24:00')], saturday: [slot('00:00', '02:00')] }, true)).toEqual([]);
    expect(paths(scheduleProblems({ friday: [slot('22:00', '02:00')] }, true))).toEqual(['friday.0.closesAt']);
    expect(paths(scheduleProblems({ friday: [slot('00:00', '00:00')] }, true))).toEqual(['friday.0.closesAt']);
  });

  test('rejects the slots that overlap, in any order', () => {
    expect(paths(scheduleProblems({ monday: [slot('08:00', '12:30'), slot('12:00', '16:00')] }, true))).toEqual(['monday.1.opensAt']);
    expect(paths(scheduleProblems({ monday: [slot('10:00', '11:00'), slot('08:00', '20:00'), slot('12:00', '13:00')] }, true))).toEqual([
      'monday.0.opensAt',
      'monday.2.opensAt',
    ]);
  });

  test('a missing time is a problem only when it has to be complete', () => {
    expect(scheduleProblems({ monday: [{ opensAt: '08:00' }] }, false)).toEqual([]);
    expect(paths(scheduleProblems({ monday: [{ opensAt: '08:00' }] }, true))).toEqual(['monday.0.closesAt']);
  });
});

describe('identifiers', () => {
  test('slug', () => {
    for (const valid of ['la-espiga', 'tienda24', 'a']) expect(slugProblem(valid)).toBeUndefined();
    for (const invalid of ['La-Espiga', 'la espiga', '-la', 'la--espiga', 'peña']) expect(slugProblem(invalid)).toBeDefined();
  });

  test('tenant', () => {
    expect(isUuid('0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90')).toBe(true);
    expect(tenantIdProblem('0D7C5A2E-3F41-4B8E-9C6D-5E2F1A7B3C90')).toBeDefined();
    expect(tenantIdProblem('la-espiga')).toBeDefined();
  });

  test('SKU', () => {
    expect(skuProblem('S'.repeat(64))).toBeUndefined();
    expect(skuProblem('S'.repeat(65))).toBeDefined();
    expect(skuProblem(' SKU-1')).toBeDefined();
  });
});

describe('document', () => {
  const product = { name: 'Pan', sku: 'SKU-1', price: 1, category: { name: 'Panes', store: { id: 1 } } };

  test('a change is checked only in what it carries', () => {
    expect(documentProblems(PRODUCT_RULES, { price: 2 }, false)).toEqual([]);
    expect(documentProblems(PRODUCT_RULES, { price: null }, false)).toEqual([]);
    expect(paths(documentProblems(PRODUCT_RULES, { price: 0 }, false))).toEqual(['price']);
    expect(paths(documentProblems(STORE_RULES, { schedule: { monday: [slot('9', '10:00')] } }, false))).toEqual(['schedule.monday.0.opensAt']);
  });

  test('a published product is complete, and its category has a store', () => {
    expect(documentProblems(PRODUCT_RULES, product, true)).toEqual([]);
    expect(paths(documentProblems(PRODUCT_RULES, {}, true))).toEqual(['name', 'sku', 'category', 'price']);
    expect(paths(documentProblems(PRODUCT_RULES, { ...product, category: { name: 'Panes', store: null } }, true))).toEqual(['category']);
  });

  test('a published store is complete', () => {
    expect(paths(documentProblems(STORE_RULES, {}, true))).toEqual([...STORE_RULES.required]);
  });
});
