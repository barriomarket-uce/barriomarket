export interface GeoPoint {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_M = 6_371_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** In a straight line, not along the streets. */
export function metersBetween(a: GeoPoint, b: GeoPoint): number {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "A 450 m en línea recta", "A 1,2 km en línea recta" */
export function distanceText(meters: number): string {
  const tens = Math.round(meters / 10) * 10;
  if (tens < 10) return 'A menos de 10 m en línea recta';
  const distance = tens < 1_000 ? `${tens} m` : `${(meters / 1_000).toFixed(1).replace('.', ',')} km`;
  return `A ${distance} en línea recta`;
}
