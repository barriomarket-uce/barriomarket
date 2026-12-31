// Whether the stock, the money and the orders agree (BM-62). Pure: snapshot.ts reads the three schemas. Only for tests:
// no service may read the schema of another one.

export interface OrderRow {
  id: string;
  tenant: string;
  status: string;
  payment: string | null;
  /** CREATED, and its time to be paid is over */
  overdue: boolean;
}
export interface ReservationRow {
  order: string;
  tenant: string | null;
  status: 'RESERVED' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';
  overdue: boolean;
  lines: { sku: string; quantity: number }[];
}
export interface StockRow {
  tenant: string;
  sku: string;
  onHand: number;
  reserved: number;
}
export interface PaymentRow {
  id: string;
  order: string;
  status: 'PROCESSING' | 'CAPTURED' | 'DECLINED' | 'VOIDED' | 'REFUND_PENDING' | 'REFUNDED';
}
/** What the simulated gateway really charged. */
export interface ChargeRow {
  payment: string;
  approved: boolean;
  refunded: boolean;
}
export interface Snapshot {
  orders: OrderRow[];
  reservations: ReservationRow[];
  stock: StockRow[];
  payments: PaymentRow[];
  charges: ChargeRow[];
  /** Events that are stored and not published, by service */
  unpublished: Record<string, number>;
}

const SOLD = new Set(['PAID', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED']);
const CLOSED = new Set(['CANCELLED', 'REJECTED']);
const productKey = (tenant: string | null, sku: string) => `${tenant}/${sku}`;

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

/** Units of each product in the reservations with that status. */
function unitsOf(reservations: ReservationRow[], status: ReservationRow['status']): Map<string, number> {
  const units = new Map<string, number>();
  for (const { tenant, lines, status: own } of reservations) {
    if (own !== status) continue;
    for (const { sku, quantity } of lines) units.set(productKey(tenant, sku), (units.get(productKey(tenant, sku)) ?? 0) + quantity);
  }
  return units;
}

/** What is still on its way: nothing can be compared until it is empty. */
export function pendingWork({ orders, reservations, payments, unpublished }: Snapshot): string[] {
  return [
    ...Object.entries(unpublished).flatMap(([service, count]) => (count > 0 ? [`${service} has ${count} events to publish`] : [])),
    ...payments.flatMap(({ id, status }) => (status === 'PROCESSING' || status === 'REFUND_PENDING' ? [`payment ${id} is ${status}`] : [])),
    ...orders.flatMap(({ id, overdue }) => (overdue ? [`order ${id} is CREATED and its time is over`] : [])),
    ...reservations.flatMap(({ order, overdue }) => (overdue ? [`reservation ${order} is RESERVED and its time is over`] : [])),
  ];
}

function problemsOfOrder(order: OrderRow, reservation: ReservationRow | undefined, payments: PaymentRow[]): string[] {
  const { id, status } = order;
  const stock = reservation?.status ?? 'MISSING';
  const captured = payments.filter((payment) => payment.status === 'CAPTURED');
  const problems: string[] = [];
  const expectStock = (...expected: string[]) => {
    if (!expected.includes(stock)) problems.push(`order ${id} is ${status} and its reservation is ${stock}, expected ${expected.join(' or ')}`);
  };
  if (SOLD.has(status)) {
    expectStock('CONFIRMED');
    if (captured.length !== 1) problems.push(`order ${id} is ${status} with ${captured.length} payments captured, expected 1`);
    else if (captured[0]?.id !== order.payment) problems.push(`order ${id} is ${status} with the payment ${order.payment}, and the captured one is ${captured[0]?.id}`);
  } else {
    if (CLOSED.has(status)) expectStock('RELEASED', 'EXPIRED');
    else if (status === 'CREATED') expectStock('RESERVED');
    else problems.push(`order ${id} has an unknown status, ${status}`);
    if (captured.length > 0) problems.push(`order ${id} is ${status} and its payment ${captured[0]?.id} was not refunded`);
  }
  return problems;
}

/**
 * Everything that does not agree. With baseline, also the units in the store: the ones that there were, less the sold
 * ones. adjusted: products that an owner changed after the baseline.
 */
export function findProblems(now: Snapshot, baseline?: Snapshot, adjusted: ReadonlySet<string> = new Set()): string[] {
  const reservations = new Map(now.reservations.map((row) => [row.order, row]));
  const payments = groupBy(now.payments, ({ order }) => order);
  const known = new Set(now.orders.map(({ id }) => id));
  const problems = now.orders.flatMap((order) => problemsOfOrder(order, reservations.get(order.id), payments.get(order.id) ?? []));

  // A reservation without an order is right while it is open: its time decides
  for (const { order, status } of now.reservations) if (status === 'CONFIRMED' && !known.has(order)) problems.push(`reservation ${order} is CONFIRMED and has no order`);
  for (const { id, order, status } of now.payments) if (status === 'CAPTURED' && !known.has(order)) problems.push(`payment ${id} is CAPTURED and has no order`);

  const charges = new Map(now.charges.map((charge) => [charge.payment, charge]));
  for (const { id, status } of now.payments) {
    const charge = charges.get(id);
    const keepsMoney = charge?.approved === true && !charge.refunded;
    if (keepsMoney !== (status === 'CAPTURED')) problems.push(`payment ${id} is ${status} and the gateway ${keepsMoney ? 'keeps' : 'does not have'} its money`);
    charges.delete(id);
  }
  for (const { payment, approved, refunded } of charges.values()) if (approved && !refunded) problems.push(`the gateway charged ${payment}, which is not a payment`);

  const open = unitsOf(now.reservations, 'RESERVED');
  const products = new Map(now.stock.map((row) => [productKey(row.tenant, row.sku), row]));
  for (const [key, { reserved }] of products) if (reserved !== (open.get(key) ?? 0)) problems.push(`${key} has ${reserved} units reserved, and its open reservations have ${open.get(key) ?? 0}`);
  for (const key of open.keys()) if (!products.has(key)) problems.push(`${key} has open reservations and no stock`);

  if (baseline) {
    const [soldBefore, sold] = [unitsOf(baseline.reservations, 'CONFIRMED'), unitsOf(now.reservations, 'CONFIRMED')];
    for (const { tenant, sku, onHand } of baseline.stock) {
      if (adjusted.has(sku)) continue;
      const key = productKey(tenant, sku);
      const expected = onHand - ((sold.get(key) ?? 0) - (soldBefore.get(key) ?? 0));
      const found = products.get(key)?.onHand;
      if (found !== expected) problems.push(`${key} has ${found} units in the store, expected ${expected}: there were ${onHand}`);
    }
  }
  return problems;
}

const countBy = (values: string[]) =>
  Object.entries(values.reduce<Record<string, number>>((counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }), {}))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, count]) => `${count} ${value}`)
    .join(', ') || 'none';

export function summary({ orders, reservations, payments }: Snapshot): string {
  const known = new Set(orders.map(({ id }) => id));
  return [
    `orders: ${countBy(orders.map(({ status }) => status))}`,
    `reservations: ${countBy(reservations.map(({ status }) => status))}; ${reservations.filter(({ order }) => !known.has(order)).length} without an order`,
    `payments: ${countBy(payments.map(({ status }) => status))}`,
  ].join('\n');
}
