import { describe, expect, it } from 'vitest';
import testStores from '../../test-stores.json' with { type: 'json' };
import { DISPATCH_AREA, REUSE_AREA, SEARCH_RADIUS_KM, TRACKING_AREA } from './config.js';
import { haversineKm } from './geo.js';
import { CLOSED_STORE, EL_VECINO, LA_ESPIGA, REUSE_STORE, STORE_WITHOUT_COURIERS, TEST_STORES, TRACKING_STORE } from './stores.js';

const centerOf = ({ centerLat, centerLon }: typeof DISPATCH_AREA) => ({ lat: centerLat, lon: centerLon });

describe('the stores of the tests', () => {
  it('are where their courier is', () => {
    expect(REUSE_STORE.location).toEqual(centerOf(REUSE_AREA));
    expect(TRACKING_STORE.location).toEqual(centerOf(TRACKING_AREA));
  });

  it('the demonstration stores reach every courier of the dispatch area', () => {
    for (const { location } of [LA_ESPIGA, EL_VECINO]) {
      expect(haversineKm(location, centerOf(DISPATCH_AREA)) + DISPATCH_AREA.radiusKm).toBeLessThan(SEARCH_RADIUS_KM);
    }
  });

  it('e2e-no-couriers is out of reach of all of them', () => {
    for (const area of [DISPATCH_AREA, REUSE_AREA, TRACKING_AREA]) {
      expect(haversineKm(STORE_WITHOUT_COURIERS.location, centerOf(area)) - area.radiusKm).toBeGreaterThan(SEARCH_RADIUS_KM);
    }
  });

  it('only e2e-closed ever closes', () => {
    for (const { slug, schedule } of testStores) {
      const days = Object.values(schedule).map((intervals) => JSON.stringify(intervals));
      expect(days, slug).toHaveLength(7);
      expect(new Set(days), slug).toEqual(new Set([slug === CLOSED_STORE.slug ? '[]' : '[{"opensAt":"00:00","closesAt":"24:00"}]']));
    }
    expect(new Set(TEST_STORES.map(({ sku }) => sku)).size).toBe(testStores.length);
  });
});
