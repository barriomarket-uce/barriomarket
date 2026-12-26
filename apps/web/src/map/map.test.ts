import { describe, expect, test } from 'vitest';
import type { TrackPoint } from '../tracking/messages';
import { CourierMotion } from './courier-motion';
import { distanceText, metersBetween } from './geo';

describe('distance', () => {
  test('in a straight line', () => {
    expect(metersBetween({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(111_195, 0);
    expect(metersBetween({ lat: -0.1822, lon: -78.4702 }, { lat: -0.1815, lon: -78.4655 })).toBeCloseTo(528, 0);
    expect(metersBetween({ lat: 5, lon: 5 }, { lat: 5, lon: 5 })).toBe(0);
  });

  test.each([
    [0, 'A menos de 10 m en línea recta'],
    [4.9, 'A menos de 10 m en línea recta'],
    [5, 'A 10 m en línea recta'],
    [452, 'A 450 m en línea recta'],
    [994, 'A 990 m en línea recta'],
    [996, 'A 1,0 km en línea recta'],
    [1_249, 'A 1,2 km en línea recta'],
  ])('%d m', (meters, text) => {
    expect(distanceText(meters)).toBe(text);
  });
});

describe('courier', () => {
  const at = (ts: number, lon = ts / 1e6): TrackPoint => ({ lat: 0, lon, ts });
  const lons = (motion: CourierMotion, now: number) => motion.at(now)?.trail.map(({ lon }) => Math.round(lon * 1e6));

  test('starts at the last position, with the way behind', () => {
    const motion = new CourierMotion();
    expect(motion.at(0)).toBeUndefined();
    motion.update([], 0, true);
    expect(motion.at(0)).toBeUndefined();
    motion.update([at(1_000), at(2_000)], 0, true);
    expect(motion.at(0)).toMatchObject({ here: { lon: 0.002 }, isMoving: false });
  });

  test('glides to the next position, and the line never goes ahead', () => {
    const motion = new CourierMotion();
    motion.update([at(1_000)], 0, true);
    motion.update([at(1_000), at(2_000)], 100, true);
    expect(lons(motion, 100)).toEqual([1_000, 1_000]);
    expect(lons(motion, 600)).toEqual([1_000, 1_500]);
    expect(motion.at(600)?.isMoving).toBe(true);
    expect(motion.at(1_100)).toMatchObject({ here: { lon: 0.002 }, isMoving: false });
    expect(motion.at(9_999)?.here.lon).toBe(0.002);
  });

  test('a position that arrives on the way does not take it back or cut the corner', () => {
    const motion = new CourierMotion();
    const route = [at(1_000), at(2_000), at(3_000)];
    motion.update(route.slice(0, 1), 0, true);
    motion.update(route.slice(0, 2), 0, true);
    motion.update(route, 500, true);
    let before = 0.0015;
    for (let now = 500; now <= 1_500; now += 50) {
      const lon = motion.at(now)?.here.lon ?? 0;
      expect(lon).toBeGreaterThanOrEqual(before - 1e-12);
      before = lon;
    }
    expect(before).toBeCloseTo(0.003, 9);
    // Halfway of what was left, it has passed the second one
    expect(lons(motion, 1_100)).toEqual([1_000, 2_000, 2_400]);
  });

  test('takes 2 s at most, and none after a long gap or without motion', () => {
    const slow = new CourierMotion();
    slow.update([at(0)], 0, true);
    slow.update([at(0), at(5_000)], 0, true);
    expect(slow.at(1_000)?.here.lon).toBeCloseTo(0.0025, 9);
    expect(slow.at(2_000)?.isMoving).toBe(false);
    slow.update([at(0), at(5_000), at(15_001)], 3_000, true);
    expect(slow.at(3_000)).toMatchObject({ here: { lon: 0.015001 }, isMoving: false });
    slow.update([at(0), at(5_000), at(15_001), at(16_000)], 4_000, false);
    expect(slow.at(4_000)?.here.lon).toBe(0.016);
  });

  test('older positions that arrive later complete the line and move nobody', () => {
    const motion = new CourierMotion();
    motion.update([at(3_000)], 0, true);
    motion.update([at(1_000), at(2_000), at(3_000)], 10, true);
    expect(lons(motion, 10)).toEqual([1_000, 2_000, 3_000, 3_000]);
    expect(motion.at(10)?.isMoving).toBe(false);
  });
});
