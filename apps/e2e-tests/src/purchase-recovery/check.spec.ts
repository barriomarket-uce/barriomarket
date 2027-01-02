import { expect, it } from 'vitest';
import type { Snapshot } from '../purchase/consistency.js';
import { problemsSince, prove } from './check.js';

const order = (id: string, status: string, payment: string | null = null) => ({ id, tenant: 't', status, payment, overdue: false });
const held = (id: string, status: Snapshot['reservations'][number]['status']) => ({ order: id, tenant: 't', status, overdue: false, lines: [{ sku: 'PAN', quantity: 2 }] });
const none = { 'order-command-service': 0, 'inventory-service': 0, 'payment-service': 0 };

/** One order was sold before the step, and an owner had adjusted the stock by hand: no matter, it starts from here. */
const BEFORE: Snapshot = {
  orders: [order('old', 'ACCEPTED', 'p0')],
  reservations: [held('old', 'CONFIRMED')],
  stock: [{ tenant: 't', sku: 'PAN', onHand: 9999, reserved: 0 }],
  payments: [{ id: 'p0', order: 'old', status: 'CAPTURED' }],
  charges: [{ payment: 'p0', approved: true, refunded: false }],
  unpublished: none,
};
/** Three orders in the step: one paid, one cancelled and one rejected. */
const AFTER: Snapshot = {
  orders: [...BEFORE.orders, order('paid', 'ACCEPTED', 'p1'), order('cancelled', 'CANCELLED'), order('rejected', 'REJECTED', 'p2')],
  reservations: [...BEFORE.reservations, held('paid', 'CONFIRMED'), held('cancelled', 'RELEASED'), held('rejected', 'RELEASED')],
  stock: [{ tenant: 't', sku: 'PAN', onHand: 9997, reserved: 0 }],
  payments: [...BEFORE.payments, { id: 'p1', order: 'paid', status: 'CAPTURED' }, { id: 'p2', order: 'rejected', status: 'REFUNDED' }],
  charges: [...BEFORE.charges, { payment: 'p1', approved: true, refunded: false }, { payment: 'p2', approved: true, refunded: true }],
  unpublished: none,
};
const CREATED = ['paid', 'cancelled', 'rejected'];

it('finds nothing when the state follows from the one before', () => {
  expect(problemsSince(BEFORE, AFTER, CREATED)).toEqual([]);
});

it('proves that it sees a lost order, a second charge and units that are not given back', () => {
  const copy = structuredClone(AFTER);
  const proofs = prove(BEFORE, AFTER, CREATED);
  expect(proofs).toHaveLength(3);
  expect(proofs.every(({ found }) => found)).toBe(true);
  expect(AFTER).toEqual(copy);
});

it('does not prove anything with a state where a mistake cannot be made', () => {
  expect(prove(BEFORE, { ...AFTER, orders: [], reservations: [] }, []).some(({ found }) => found)).toBe(false);
});

it.each<[string, (now: Snapshot) => void, string[], string]>([
  ['an order that was answered and is not there', () => undefined, [...CREATED, 'gone'], 'order gone was answered 201 and does not exist'],
  ['an order from before that is gone', (now) => now.orders.shift(), CREATED, 'order old existed before'],
  ['an order that no customer has', (now) => now.orders.push(order('twin', 'CANCELLED')), CREATED, 'order twin exists and no customer has it'],
  ['the same order for two customers', () => undefined, [...CREATED, 'paid'], 'two customers got the same order'],
  ['stock that somebody changed in the step', (now) => now.stock.forEach((row) => (row.onHand += 1)), CREATED, 'has 9998 units in the store, expected 9997'],
])('finds %s', (_name, alter, created, expected) => {
  const now = structuredClone(AFTER);
  alter(now);
  expect(problemsSince(BEFORE, now, created).join('\n')).toContain(expected);
});
