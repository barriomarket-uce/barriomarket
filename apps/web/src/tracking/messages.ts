import type { GeoPoint } from '../shop/catalog';
import { parsePoint } from '../orders/order';

export const SUBPROTOCOL = 'bm.tracking.v1';

/** Where the courier was. ts is the time of their phone, in epoch milliseconds. */
export interface TrackPoint extends GeoPoint {
  ts: number;
}

export type TrackingMessage = { type: 'position'; point: TrackPoint } | { type: 'ended' };

export function parseTrackPoint(value: unknown): TrackPoint | undefined {
  const point = parsePoint(value);
  const ts = (value as { ts?: unknown } | undefined)?.ts;
  return point && Number.isSafeInteger(ts) && Number(ts) >= 0 ? { ...point, ts: Number(ts) } : undefined;
}

/** A message of libs/contracts/ws/tracking.md about this order. Undefined for anything else, which is ignored. */
export function parseMessage(data: unknown, orderId: string): TrackingMessage | undefined {
  if (typeof data !== 'string') return undefined;
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof body !== 'object' || body === null) return undefined;
  const { type, orderId: about } = body as Record<string, unknown>;
  if (typeof about !== 'string' || about.toLowerCase() !== orderId.toLowerCase()) return undefined;
  if (type === 'ended') return { type };
  const point = type === 'position' ? parseTrackPoint(body) : undefined;
  return point && { type: 'position', point };
}
