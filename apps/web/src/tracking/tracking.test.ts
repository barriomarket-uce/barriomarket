import { describe, expect, test, vi } from 'vitest';
import { ORDER_ID } from '../orders/testing';
import { parseMessage, parseTrackPoint } from './messages';
import { position, TICKET, TRIP_ID } from './testing';
import { mergePoints } from './track';
import { InvalidTrackingError, TrackingApi } from './tracking-api';

const at = (ts: number) => ({ lat: -0.18, lon: -78.47, ts });

describe('messages', () => {
  test('of the contract, also with fields that this version does not know', () => {
    expect(parseMessage(position(5, { speed: 20, heading: 90, more: 1 }), ORDER_ID)).toEqual({ type: 'position', point: { lat: -0.18, lon: -78.47, ts: 5 } });
    expect(parseMessage(JSON.stringify({ type: 'ended', orderId: ORDER_ID.toUpperCase(), tripId: TRIP_ID }), ORDER_ID)).toEqual({ type: 'ended' });
  });

  test.each([
    ['binary', new ArrayBuffer(2)],
    ['not JSON', '{"type'],
    ['null', 'null'],
    ['an unknown type', position(5, { type: 'eta' })],
    ['another order', position(5, { orderId: 'other' })],
    ['a latitude that is not one', position(5, { lat: 90.1 })],
    ['a text', position(5, { lon: '-78' })],
    ['without ts', position(5, { ts: undefined })],
    ['a negative ts', position(-1)],
    ['a decimal ts', position(1.5)],
  ])('ignores %s', (_, data) => {
    expect(parseMessage(data, ORDER_ID)).toBeUndefined();
  });

  test('a point needs all its parts', () => {
    for (const value of [null, undefined, 7, {}, { lat: 0, lon: 0 }]) expect(parseTrackPoint(value)).toBeUndefined();
  });
});

test('the saved route and the live positions join in order, each one once', () => {
  const live = [at(3), at(5)];
  expect(mergePoints(live, [at(1), at(2), at(3), at(4), at(4)]).map(({ ts }) => ts)).toEqual([1, 2, 3, 4, 5]);
  expect(mergePoints(live, [at(3)])).toBe(live);
});

describe('API', () => {
  const { signal } = new AbortController();
  const answering = (...bodies: unknown[]) => {
    const request = vi.fn<(path: string, init?: { method?: string }) => Promise<Response>>(async () => Response.json(bodies.shift()));
    return { request, api: new TrackingApi({ request, webSocketUrl: (path) => `ws://x${path}` }) };
  };

  test('asks for a ticket with POST, and never repeats what it got when it is not one', async () => {
    const { request, api } = answering({ ticket: TICKET }, { ticket: 'secret,secret' });
    expect(await api.ticket(ORDER_ID, signal)).toBe(TICKET);
    expect(request).toHaveBeenCalledWith(`/api/v1/tracking/orders/${ORDER_ID}/tickets`, expect.objectContaining({ method: 'POST' }));
    const error = await api.ticket(ORDER_ID, signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidTrackingError);
    expect(String(error)).not.toContain('secret');
  });

  test('reads every page of the route', async () => {
    const { request, api } = answering({ points: [at(1), at(2)], nextAfter: 2 }, { points: [at(3), { lat: 'x' }], nextAfter: null });
    expect((await api.track(ORDER_ID, signal)).map(({ ts }) => ts)).toEqual([1, 2, 3]);
    expect(request.mock.calls.map(([path]) => path.split('/track').at(-1))).toEqual(['', '?after=2']);
  });

  test('a page that does not advance is the last one', async () => {
    const { request, api } = answering({ points: [at(7)], nextAfter: 7 }, { points: [at(7)], nextAfter: 7 });
    expect(await api.track(ORDER_ID, signal, 6)).toEqual([at(7)]);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
