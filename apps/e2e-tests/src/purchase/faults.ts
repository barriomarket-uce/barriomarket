// One mistake of each kind, for a copy of a state that is right: findProblems has to see every one of them. The unit test
// uses them, and "check.ts prove" does it with the data of a real run.
import type { Snapshot } from './consistency.js';

export interface Fault {
  name: string;
  /** Changes the copy. False when the run has nothing to change. */
  alter(copy: Snapshot): boolean;
  /** Part of the problem that has to be reported */
  expected: string;
  needsBaseline?: true;
}

/** What an outage must not do. purchase-recovery makes the three in a copy of the data of every run. */
export const LOST_ORDER = 'an order that was lost';
export const CHARGED_TWICE = 'an order that was charged twice';
export const UNITS_KEPT = 'a closed order whose units were not given back';

function change<T>(row: T | undefined, alter: (row: T) => void): boolean {
  if (row === undefined) return false;
  alter(row);
  return true;
}
function remove<T>(rows: T[], matches: (row: T) => boolean): boolean {
  const index = rows.findIndex(matches);
  if (index >= 0) rows.splice(index, 1);
  return index >= 0;
}
const orderIn = (copy: Snapshot, ...statuses: string[]) => copy.orders.find(({ status }) => statuses.includes(status));
const reservationOf = (copy: Snapshot, id?: string) => copy.reservations.find(({ order }) => order === id);
const paymentOf = (copy: Snapshot, id: string | undefined, status: string) => copy.payments.find((row) => row.order === id && row.status === status);
/** A closed order that was refunded */
const refunded = (copy: Snapshot) => copy.payments.find(({ status }) => status === 'REFUNDED');
const chargeOf = (copy: Snapshot, id?: string) => copy.charges.find(({ payment }) => payment === id);

export const FAULTS: Fault[] = [
  { name: 'a paid order whose units were given back', expected: 'is RELEASED, expected CONFIRMED', alter: (copy) => change(reservationOf(copy, orderIn(copy, 'PAID', 'ACCEPTED', 'DELIVERED')?.id), (row) => (row.status = 'RELEASED')) },
  { name: 'a paid order without a reservation', expected: 'is MISSING, expected CONFIRMED', alter: (copy) => remove(copy.reservations, ({ order }) => order === orderIn(copy, 'PAID', 'ACCEPTED', 'DELIVERED')?.id) },
  { name: 'a paid order that nobody paid', expected: 'with 0 payments captured', alter: (copy) => remove(copy.payments, ({ order, status }) => status === 'CAPTURED' && order === orderIn(copy, 'PAID', 'ACCEPTED', 'DELIVERED')?.id) },
  {
    name: CHARGED_TWICE,
    expected: 'with 2 payments captured',
    alter: (copy) => change(paymentOf(copy, orderIn(copy, 'PAID', 'ACCEPTED', 'DELIVERED')?.id, 'CAPTURED'), (row) => {
      copy.payments.push({ ...row, id: 'second' });
      copy.charges.push({ payment: 'second', approved: true, refunded: false });
    }),
  },
  { name: LOST_ORDER, expected: 'and has no order', alter: (copy) => remove(copy.orders, ({ status }) => status === 'PAID' || status === 'ACCEPTED' || status === 'DELIVERED') },
  {
    name: UNITS_KEPT,
    expected: 'units reserved, and its open reservations have',
    // The reservation says that they are back, and the stock does not have them
    alter: (copy) => {
      const closed = copy.orders.filter(({ status }) => status === 'CANCELLED' || status === 'REJECTED').map(({ id }) => reservationOf(copy, id));
      const given = closed.find((row) => row?.status === 'RELEASED' && row.lines.length > 0);
      const [line] = given?.lines ?? [];
      return change(copy.stock.find(({ tenant, sku }) => tenant === given?.tenant && sku === line?.sku), (row) => (row.reserved += line?.quantity ?? 0));
    },
  },
  { name: 'a paid order with the reference of another payment', expected: 'and the captured one is', alter: (copy) => change(orderIn(copy, 'PAID', 'ACCEPTED', 'DELIVERED'), (row) => (row.payment = 'another')) },
  { name: 'a closed order that keeps its units', expected: 'is CONFIRMED, expected RELEASED or EXPIRED', alter: (copy) => change(reservationOf(copy, orderIn(copy, 'CANCELLED', 'REJECTED')?.id), (row) => (row.status = 'CONFIRMED')) },
  { name: 'a closed order that was not refunded', expected: 'was not refunded', alter: (copy) => change(refunded(copy), (row) => {
      row.status = 'CAPTURED';
      change(chargeOf(copy, row.id), (charge) => (charge.refunded = false));
    }) },
  { name: 'a refund that never reached the gateway', expected: 'the gateway keeps its money', alter: (copy) => change(chargeOf(copy, refunded(copy)?.id), (row) => (row.refunded = false)) },
  { name: 'a payment that the gateway does not have', expected: 'the gateway does not have its money', alter: (copy) => change(copy.payments.find(({ status }) => status === 'CAPTURED'), ({ id }) => remove(copy.charges, ({ payment }) => payment === id)) },
  { name: 'a charge without a payment', expected: 'which is not a payment', alter: (copy) => copy.charges.push({ payment: 'nobody', approved: true, refunded: false }) > 0 },
  { name: 'an open order without its units', expected: 'expected RESERVED', alter: (copy) => change(reservationOf(copy, orderIn(copy, 'CREATED')?.id), (row) => (row.status = 'EXPIRED')) },
  { name: 'sold units without an order', expected: 'is CONFIRMED and has no order', alter: (copy) => copy.reservations.push({ order: 'nobody', tenant: copy.stock[0]?.tenant ?? '', status: 'CONFIRMED', overdue: false, lines: [] }) > 0 },
  { name: 'a payment without an order', expected: 'is CAPTURED and has no order', alter: (copy) => {
      copy.charges.push({ payment: 'lost', approved: true, refunded: false });
      return copy.payments.push({ id: 'lost', order: 'nobody', status: 'CAPTURED' }) > 0;
    } },
  { name: 'reserved units that no reservation has', expected: 'units reserved, and its open reservations have', alter: (copy) => change(copy.stock[0], (row) => (row.reserved += 1)) },
  { name: 'a unit that disappeared from the store', expected: 'units in the store, expected', needsBaseline: true, alter: (copy) => change(copy.stock[0], (row) => (row.onHand -= 1)) },
];
