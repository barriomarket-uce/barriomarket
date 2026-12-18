import type { DispatchArea } from './config.js';

const EARTH_RADIUS_KM = 6371.0088;

export interface GeoPoint {
  lat: number;
  lon: number;
}

/** Great-circle distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Uniform random point within the area (same placement as courier-sim's RandomPoint).
 * @param random source of numbers in [0, 1)
 */
export function randomPoint(area: DispatchArea, random: () => number = Math.random): GeoPoint {
  const distanceKm = area.radiusKm * Math.sqrt(random());
  const bearing = 2 * Math.PI * random();
  const dLat = (distanceKm / EARTH_RADIUS_KM) * Math.cos(bearing);
  const dLon = ((distanceKm / EARTH_RADIUS_KM) * Math.sin(bearing)) / Math.cos((area.centerLat * Math.PI) / 180);
  return {
    lat: area.centerLat + (dLat * 180) / Math.PI,
    lon: area.centerLon + (dLon * 180) / Math.PI,
  };
}
