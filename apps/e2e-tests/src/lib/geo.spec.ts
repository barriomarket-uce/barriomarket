import { describe, expect, it } from 'vitest';
import { DISPATCH_AREA, REUSE_AREA, SEARCH_RADIUS_KM } from './config.js';
import { haversineKm, randomPoint } from './geo.js';

describe('haversineKm', () => {
  it('is zero for the same point and symmetric', () => {
    const a = { lat: -0.1807, lon: -78.4678 };
    const b = { lat: -0.2105, lon: -78.491 };
    expect(haversineKm(a, a)).toBe(0);
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9);
  });

  it('measures one degree of latitude as about 111.2 km', () => {
    expect(haversineKm({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111.2, 0);
  });
});

describe('test areas', () => {
  it('keeps the couriers of each area out of the search radius of the other', () => {
    const distance = haversineKm(
      { lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon },
      { lat: REUSE_AREA.centerLat, lon: REUSE_AREA.centerLon },
    );
    expect(distance).toBeGreaterThan(DISPATCH_AREA.radiusKm + REUSE_AREA.radiusKm + SEARCH_RADIUS_KM);
  });

  it('keeps the courier of the reuse area a candidate wherever it ends its trip', () => {
    expect(2 * REUSE_AREA.radiusKm).toBeLessThan(SEARCH_RADIUS_KM);
  });
});

describe('randomPoint', () => {
  it('places every point within the radius of the area', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const center = { lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon };
    for (let i = 0; i < 1000; i++) {
      expect(haversineKm(center, randomPoint(DISPATCH_AREA, random))).toBeLessThanOrEqual(DISPATCH_AREA.radiusKm + 1e-6);
    }
  });

  it('returns the center when the random source gives 0', () => {
    expect(randomPoint(DISPATCH_AREA, () => 0)).toEqual({ lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon });
  });
});
