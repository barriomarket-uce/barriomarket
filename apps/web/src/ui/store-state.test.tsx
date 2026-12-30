import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { closedText, StoreState } from './store-state';

const OPENING = new Date('2026-12-31T16:00:00Z');
const said = (now: string, opensAt: Date | undefined = OPENING) => closedText({ opensAt }, new Date(now));

test('the opening is an hour when it is today in Ecuador, and a day and an hour when it is not', () => {
  // 10:59 of the same day
  expect(said('2026-12-31T15:59:00Z')).toBe('La tienda está cerrada. Abre a las 11:00.');
  // 00:00 of the same day, and 23:59 of the day before. In UTC both are the 31
  expect(said('2026-12-31T05:00:00Z')).toBe('La tienda está cerrada. Abre a las 11:00.');
  expect(said('2026-12-31T04:59:59Z')).toBe('La tienda está cerrada. Abre el 31 dic a las 11:00.');
  // An opening at 23:30 is already the next day in UTC
  expect(said('2026-12-31T16:00:00Z', new Date('2027-01-01T04:30:00Z'))).toBe('La tienda está cerrada. Abre a las 23:30.');
  // From Saturday to Monday, over the end of the year
  expect(said('2027-01-02T22:00:00Z', new Date('2027-01-04T16:00:00Z'))).toBe('La tienda está cerrada. Abre el 4 ene a las 11:00.');
});

test('an opening that nobody knows, or that already passed, is not said', () => {
  expect(closedText({}, new Date('2026-12-31T15:00:00Z'))).toBe('La tienda está cerrada.');
  expect(said('2026-12-31T16:00:00Z')).toBe('La tienda está cerrada.');
});

test('the chip of a store', () => {
  const chip = (open: boolean, opensAt?: Date) =>
    render(<StoreState store={{ open, opensAt }} now={new Date('2026-12-31T15:00:00Z')} />).container.textContent;
  expect(chip(true)).toBe('Abierto');
  expect(chip(false)).toBe('Cerrado');
  expect(chip(false, OPENING)).toBe('Cerrado · abre a las 11:00');
  expect(chip(false, new Date('2027-01-02T16:00:00Z'))).toBe('Cerrado · abre el 2 ene a las 11:00');
});
