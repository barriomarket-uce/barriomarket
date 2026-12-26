import { ORDER_ID } from '../orders/testing';

export const TRIP_ID = 'trip-1';
export const TICKET = 'T'.repeat(43);

/** A position as the server sends it. */
export const position = (ts: number, changes: Record<string, unknown> = {}): string =>
  JSON.stringify({ type: 'position', orderId: ORDER_ID, tripId: TRIP_ID, lat: -0.18, lon: -78.47, ts, ...changes });

export const ended = JSON.stringify({ type: 'ended', orderId: ORDER_ID, tripId: TRIP_ID });
