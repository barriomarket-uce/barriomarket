import type { TileLayerOptions } from 'leaflet';

/**
 * The only place that knows where the map comes from. To change it: this file and img-src in nginx.conf.
 * Policy: https://operations.osmfoundation.org/policies/tiles/ (this exact address, visible attribution, no
 * loading in advance and no skipping the cache).
 */
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export const TILE_OPTIONS: TileLayerOptions = {
  maxZoom: 19,
  // The page sends no referrer (nginx.conf) and the policy asks for one: only the origin, only here
  referrerPolicy: 'strict-origin',
};

export const ATTRIBUTION = { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };
