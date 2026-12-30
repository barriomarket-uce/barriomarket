import { describe, expect, it } from 'vitest';
import { DISPATCH_AREA } from '../lib/config.js';
import { classify, dropOffKey, dropOffOf, networkFailure, reconcile, type Answer } from './traffic.js';

const ID = '5e6f1c1a-3b1e-4f8e-9a55-0d9d3d1f2a10';
const answer = (status: number, body: unknown, extra: Partial<Answer> = {}): Answer => ({
  status,
  contentType: 'application/json',
  location: null,
  text: typeof body === 'string' ? body : JSON.stringify(body),
  ...extra,
});
const page = answer(200, '<html><title>Iniciar sesión · BarrioMarket</title></html>', { contentType: 'text/html' });
const order = answer(200, { orderId: ID, status: 'CREATED', lines: [] });
const track = answer(200, { orderId: ID, points: [{ lat: 0, lon: 0, ts: 1 }] });
const created = answer(201, { orderId: ID, status: 'CREATED' }, { location: `http://kong/api/v1/orders/${ID}` });

describe('classify', () => {
  it('accepts the answer of each service', () => {
    expect(classify('web', page).outcome).toBe('ok');
    expect(classify('read', order, ID).outcome).toBe('ok');
    expect(classify('track', track, ID).outcome).toBe('ok');
    expect(classify('create', created).outcome).toBe('ok');
  });

  it('sees that a 200 or a 404 comes from another service', () => {
    expect(classify('read', page, ID).outcome).toBe('wrong');
    expect(classify('read', track, ID).outcome).toBe('wrong');
    expect(classify('track', order, ID).outcome).toBe('wrong');
    expect(classify('web', order).outcome).toBe('wrong');
    expect(classify('create', { ...created, location: null }).outcome).toBe('wrong');
    expect(classify('read', answer(404, 'Not found'), ID)).toEqual({ outcome: 'wrong', detail: '404' });
  });

  it('sees another order than the requested one, and a route without points', () => {
    expect(classify('read', order, 'another').outcome).toBe('wrong');
    expect(classify('track', answer(200, { orderId: ID, points: [] }), ID).outcome).toBe('wrong');
  });

  it('keeps the status of any other error', () => {
    expect(classify('read', answer(503, 'no Route'), ID)).toEqual({ outcome: 'error', detail: '503' });
    expect(classify('create', answer(429, {}))).toEqual({ outcome: 'error', detail: '429' });
  });
});

describe('networkFailure', () => {
  const refused = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });

  it('is of the tunnel only when there is one', () => {
    expect(networkFailure(refused, true)).toEqual({ outcome: 'tunnel', detail: 'ECONNREFUSED' });
    expect(networkFailure(refused, false)).toEqual({ outcome: 'error', detail: 'ECONNREFUSED' });
  });

  it('takes a timeout as an error of the service', () => {
    expect(networkFailure(new DOMException('late', 'TimeoutError'), true)).toEqual({ outcome: 'error', detail: 'timeout' });
  });
});

it('reconcile finds the lost, the duplicated and the ambiguous orders', () => {
  const sent = new Map<string, string | undefined>([
    ['good', '1'],
    ['lost', '2'],
    ['twice', '3'],
    ['other id', '4'],
    ['cut but created', undefined],
    ['cut and absent', undefined],
    ['cut and created twice', undefined],
  ]);
  const listed = [
    { dropOff: 'good', orderId: '1' },
    { dropOff: 'twice', orderId: '3' },
    { dropOff: 'twice', orderId: '9' },
    { dropOff: 'other id', orderId: '8' },
    { dropOff: 'cut but created', orderId: '5' },
    { dropOff: 'cut and created twice', orderId: '6' },
    { dropOff: 'cut and created twice', orderId: '7' },
    { dropOff: 'of another run', orderId: '10' },
  ];
  expect(reconcile(sent, listed)).toEqual({
    accepted: 4,
    lost: ['lost'],
    duplicated: ['twice', 'other id', 'cut and created twice'],
    ambiguousCreated: 2,
    ambiguousAbsent: 1,
  });
});

it('every order of a run has a point of its own, close to the center', () => {
  const points = Array.from({ length: 5000 }, (_, index) => dropOffOf(DISPATCH_AREA, index));
  expect(new Set(points.map(dropOffKey)).size).toBe(points.length);
  expect(Math.abs((points.at(-1)?.lat ?? 0) - DISPATCH_AREA.centerLat)).toBeLessThan(0.006);
});
