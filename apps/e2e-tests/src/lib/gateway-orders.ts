// Orders of the demo tenant through Kong, for the scripts that measure a cluster.
import { required } from './gateway-session.js';
import type { GeoPoint } from './geo.js';
import { idempotencyHeader, newOrderRequest } from './order-client.js';
import { LA_ESPIGA } from './stores.js';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface Tokens {
  customer: string;
  owner: string;
}

/** Body of an order in La Espiga, the store of the demo tenant, whose id changes with each lab. */
export const orderOf = (tenantId: string, dropOff: GeoPoint): unknown => newOrderRequest(dropOff, { ...LA_ESPIGA, tenantId });

/** One request of the preparation: any answer other than the expected one ends the run. */
export async function call(path: string, token: string, expected: number, body?: unknown, headers = {}): Promise<Record<string, unknown>> {
  const response = await fetch(`${required('BASE_URL')}${path}`, {
    method: expected === 200 ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status !== expected) throw new Error(`${path} returned ${response.status}, expected ${expected}`);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/** Creates an order and gives its id. */
export async function createdOrder(token: string, body: unknown): Promise<string> {
  return String((await call('/api/v1/orders', token, 201, body, idempotencyHeader()))['orderId']);
}

/** Creates an order, pays it and accepts it: it only needs to be marked as ready. */
export async function acceptedOrder(tokens: Tokens, body: unknown): Promise<string> {
  const id = await createdOrder(tokens.customer, body);
  for (const step of ['payment-confirmation', 'acceptance']) await call(`/api/v1/orders/${id}/${step}`, tokens.owner, 204);
  return id;
}

/** Several of them, without going over a rate: Kong allows 100 requests/s to one address (ADR-010). */
export async function acceptedOrders(count: number, requestsPerSecond: number, create: () => Promise<string>): Promise<string[]> {
  const spacing = (1000 * 3) / requestsPerSecond;
  return Promise.all(Array.from({ length: count }, (_, i) => sleep(i * spacing).then(create)));
}
