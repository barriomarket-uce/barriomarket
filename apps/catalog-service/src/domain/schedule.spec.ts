import { describe, expect, test } from 'vitest';
import { DAYS, openingAt, type Slot, toLocalIso, type WeeklySchedule } from './schedule.js';

const week = (days: Partial<Record<(typeof DAYS)[number], [string, string][]>>): WeeklySchedule =>
  Object.fromEntries(
    DAYS.map((day): [string, Slot[]] => [day, (days[day] ?? []).map(([opensAt, closesAt]) => ({ opensAt, closesAt }))]),
  ) as unknown as WeeklySchedule;
const everyDay = (...slots: [string, string][]) => week(Object.fromEntries(DAYS.map((day) => [day, slots])));
/** Hour of Quito. 2026-12-27 is a Sunday, and 2026-12-28 a Monday. */
const at = (local: string) => new Date(`${local}-05:00`);
const next = (schedule: WeeklySchedule, local: string) => {
  const { open, opensAt } = openingAt(schedule, at(local));
  return open ? 'open' : opensAt && toLocalIso(opensAt);
};

describe('opening hours', () => {
  test('a store of 24 hours never closes', () => {
    const always = everyDay(['00:00', '24:00']);
    for (const day of ['27', '28', '29', '30', '31']) {
      for (const time of ['00:00:00', '05:00:00', '12:00:00', '19:00:00', '23:59:59.999']) expect(next(always, `2026-12-${day}T${time}`)).toBe('open');
    }
  });

  test('the opening minute is included and the closing one is not', () => {
    const lunch = everyDay(['12:00', '15:30']);
    expect(next(lunch, '2026-12-28T11:59:59')).toBe('2026-12-28T12:00:00-05:00');
    expect(next(lunch, '2026-12-28T12:00:00')).toBe('open');
    expect(next(lunch, '2026-12-28T15:29:59')).toBe('open');
    expect(next(lunch, '2026-12-28T15:30:00')).toBe('2026-12-29T12:00:00-05:00');
  });

  test('a night goes on after midnight', () => {
    const night = week({ friday: [['22:00', '24:00']], saturday: [['00:00', '02:00']] });
    expect(next(night, '2027-01-01T23:59:59')).toBe('open');
    expect(next(night, '2027-01-02T00:00:00')).toBe('open');
    expect(next(night, '2027-01-02T01:59:59')).toBe('open');
    expect(next(night, '2027-01-02T02:00:00')).toBe('2027-01-08T22:00:00-05:00');
  });

  test('from Sunday to Monday', () => {
    const weekend = week({ sunday: [['20:00', '24:00']], monday: [['00:00', '01:00'], ['09:00', '18:00']] });
    expect(next(weekend, '2026-12-27T23:59:59')).toBe('open');
    expect(next(weekend, '2026-12-28T00:30:00')).toBe('open');
    expect(next(weekend, '2026-12-28T01:00:00')).toBe('2026-12-28T09:00:00-05:00');
    expect(next(weekend, '2026-12-28T18:00:00')).toBe('2027-01-03T20:00:00-05:00');
  });

  test('between two slots, in any order, the next one is the nearest', () => {
    const split = everyDay(['18:00', '22:00'], ['08:00', '13:00']);
    expect(next(split, '2026-12-28T07:00:00')).toBe('2026-12-28T08:00:00-05:00');
    expect(next(split, '2026-12-28T14:00:00')).toBe('2026-12-28T18:00:00-05:00');
  });

  test('the only slot of the week, once it has passed, is in seven days', () => {
    const once = week({ monday: [['08:00', '09:00']] });
    expect(next(once, '2026-12-28T09:00:00')).toBe('2027-01-04T08:00:00-05:00');
  });

  test('a store without hours is closed and does not say when it opens', () => {
    expect(openingAt(week({}), at('2026-12-28T12:00:00'))).toEqual({ open: false, opensAt: null });
  });

  test('the offset is the one of America/Guayaquil all year', () => {
    const format = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil', dateStyle: 'short', timeStyle: 'medium' });
    for (let month = 0; month < 12; month += 1) {
      const instant = new Date(Date.UTC(2027, month, 15, 3, 4, 5));
      expect(toLocalIso(instant)).toBe(`${format.format(instant).replace(' ', 'T')}-05:00`);
    }
  });
});
