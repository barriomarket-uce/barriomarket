import type { Order } from './order';

export const ORDER_ID = '1a2b3c4d-0000-4000-8000-000000000001';

/** Answer of order-query-service, with the nulls that it sends. */
export function orderJson(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orderId: ORDER_ID,
    status: 'CREATED',
    orderVersion: 0,
    currency: 'USD',
    lines: [{ productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', quantity: 2, unitPrice: '0.35' }],
    deliveryFee: '0.90',
    discount: '0.00',
    total: '1.60',
    cancellationReason: null,
    rejectionReason: null,
    createdAt: '2026-12-26T17:01:00.123456Z',
    paidAt: null,
    updatedAt: '2026-12-26T17:01:00.5Z',
    ...changes,
  };
}

export function anOrder(changes: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    status: 'CREATED',
    version: 0,
    lines: [{ productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', quantity: 2, unitPrice: 35 }],
    deliveryFee: 90,
    discount: 0,
    total: 160,
    dates: { createdAt: new Date('2026-12-26T17:01:00Z') },
    ...changes,
  };
}
