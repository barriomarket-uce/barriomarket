import { describe, expect, it } from 'vitest';
import { classifyOrders, isSettled, podUrls, urlList } from './prod-observation.js';

describe('classifyOrders', () => {
  it('keeps only orders that reached READY_FOR_PICKUP and groups them', () => {
    const run = classifyOrders([
      { orderId: 'created', status: 'CREATED' },
      { orderId: 'accepted', status: 'ACCEPTED' },
      { orderId: 'cancelled', status: 'CANCELLED' },
      { orderId: 'waiting', status: 'READY_FOR_PICKUP', dispatchFailure: null },
      { orderId: 'assigned', status: 'ASSIGNED' },
      { orderId: 'in-transit', status: 'IN_TRANSIT' },
      { orderId: 'delivered', status: 'DELIVERED' },
      { orderId: 'failed', status: 'READY_FOR_PICKUP', dispatchFailure: { reason: 'NO_COURIER' } },
    ]);
    expect([...run.readyOrders].sort()).toEqual(['assigned', 'delivered', 'failed', 'in-transit', 'waiting']);
    expect([...run.assignedOrders].sort()).toEqual(['assigned', 'delivered', 'in-transit']);
    expect([...run.failedOrders]).toEqual(['failed']);
  });
});

describe('isSettled', () => {
  it('waits until the completed flows are projected and every ready order is assigned or failed', () => {
    const waiting = classifyOrders([
      { orderId: 'a', status: 'ASSIGNED' },
      { orderId: 'b', status: 'READY_FOR_PICKUP' },
    ]);
    expect(isSettled(waiting, 2)).toBe(false);

    const missing = classifyOrders([{ orderId: 'a', status: 'ASSIGNED' }]);
    expect(isSettled(missing, 2)).toBe(false);

    const settled = classifyOrders([
      { orderId: 'a', status: 'ASSIGNED' },
      { orderId: 'b', status: 'READY_FOR_PICKUP', dispatchFailure: { reason: 'NO_COURIER' } },
    ]);
    expect(isSettled(settled, 2)).toBe(true);
  });
});

describe('urlList', () => {
  it('splits and trims a comma-separated list', () => {
    expect(urlList(' http://a:1/metrics, ,http://b:2/metrics ')).toEqual(['http://a:1/metrics', 'http://b:2/metrics']);
    expect(urlList(undefined)).toEqual([]);
  });
});

describe('podUrls', () => {
  it('reads the name and the address of each pod, also of one without a port-forward', () => {
    expect(podUrls('fleet-a=http://localhost:1/metrics?a=b,fleet-b=')).toEqual([
      { pod: 'fleet-a', url: 'http://localhost:1/metrics?a=b' },
      { pod: 'fleet-b', url: '' },
    ]);
    expect(podUrls(undefined)).toEqual([]);
  });
});
