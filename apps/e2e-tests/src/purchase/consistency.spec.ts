import { describe, expect, it } from 'vitest';
import { findProblems, pendingWork, summary, type Snapshot } from './consistency.js';
import { ADJUSTED } from './shopper.js';
import { FAULTS } from './faults.js';

const reservation = (order: string, status: Snapshot['reservations'][number]['status']) =>
  ({ order, tenant: 't', status, overdue: false, lines: [{ sku: 'PAN', quantity: 2 }] });
const order = (id: string, status: string, payment: string | null = null) => ({ id, tenant: 't', status, payment, overdue: false });
const charge = (payment: string, refunded = false) => ({ payment, approved: true, refunded });

/** Two units sold in each of the two paid orders, two set aside, and the rest given back. */
const RIGHT: Snapshot = {
  orders: [order('paid', 'PAID', 'p1'), order('delivered', 'DELIVERED', 'p2'), order('open', 'CREATED'), order('unpaid', 'CANCELLED'), order('late', 'CANCELLED'), order('rejected', 'REJECTED', 'p4')],
  reservations: [reservation('paid', 'CONFIRMED'), reservation('delivered', 'CONFIRMED'), reservation('open', 'RESERVED'), reservation('unpaid', 'EXPIRED'), reservation('late', 'RELEASED'), reservation('rejected', 'RELEASED'), reservation('orphan', 'EXPIRED')],
  stock: [{ tenant: 't', sku: 'PAN', onHand: 6, reserved: 2 }],
  payments: [
    { id: 'p0', order: 'paid', status: 'DECLINED' },
    { id: 'p1', order: 'paid', status: 'CAPTURED' },
    { id: 'p2', order: 'delivered', status: 'CAPTURED' },
    { id: 'p3', order: 'late', status: 'REFUNDED' },
    { id: 'p4', order: 'rejected', status: 'REFUNDED' },
    { id: 'p5', order: 'open', status: 'VOIDED' },
  ],
  charges: [{ payment: 'p0', approved: false, refunded: false }, charge('p1'), charge('p2'), charge('p3', true), charge('p4', true), { payment: 'p5', approved: false, refunded: false }],
  unpublished: { 'order-command-service': 0, 'inventory-service': 0, 'payment-service': 0 },
};
/** One order was already sold */
const BASELINE: Snapshot = { ...RIGHT, orders: [], payments: [], charges: [], reservations: [reservation('delivered', 'CONFIRMED')], stock: [{ tenant: 't', sku: 'PAN', onHand: 8, reserved: 0 }] };

describe('findProblems', () => {
  it('finds nothing when everything agrees', () => {
    expect(findProblems(RIGHT, BASELINE)).toEqual([]);
    expect(pendingWork(RIGHT)).toEqual([]);
    expect(summary(RIGHT)).toContain('orders: 2 CANCELLED, 1 CREATED, 1 DELIVERED, 1 PAID, 1 REJECTED');
    expect(summary(RIGHT)).toContain('1 without an order');
  });

  it.each(FAULTS)('finds $name', ({ alter, expected }) => {
    const copy = structuredClone(RIGHT);
    expect(alter(copy)).toBe(true);
    expect(findProblems(copy, BASELINE).join('\n')).toContain(expected);
  });

  it('does not compare the units of a product that an owner adjusted', () => {
    const adjusted = { ...RIGHT, stock: [{ tenant: 't', sku: 'PAN', onHand: 50, reserved: 2 }] };
    expect(findProblems(adjusted, BASELINE)).toEqual(['t/PAN has 50 units in the store, expected 6: there were 8']);
    expect(findProblems(adjusted, BASELINE, new Set(['PAN']))).toEqual([]);
  });
});

it('only these products are not compared with the units that there were', () => {
  expect([...ADJUSTED].sort()).toEqual(['SKU-APLANCHADO', 'SKU-E2E-REUSE-TORTA', 'SKU-E2E-STOCK-PAN', 'SKU-E2E-STOCK-TORTA']);
});

it('pendingWork names what is on its way', () => {
  const busy: Snapshot = {
    ...RIGHT,
    orders: [{ ...order('open', 'CREATED'), overdue: true }],
    reservations: [{ ...reservation('open', 'RESERVED'), overdue: true }],
    payments: [{ id: 'p1', order: 'open', status: 'PROCESSING' }, { id: 'p2', order: 'open', status: 'REFUND_PENDING' }],
    unpublished: { 'payment-service': 2 },
  };
  expect(pendingWork(busy)).toHaveLength(5);
});
