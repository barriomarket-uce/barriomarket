// Orders of the demo tenant through Kong, for the scripts that measure a cluster.
import { readFileSync } from 'node:fs';
import { required } from './gateway-session.js';
import type { GeoPoint } from './geo.js';
import { idempotencyHeader, newOrderRequest } from './order-client.js';
import { pollUntil } from './order-query-client.js';
import { LA_ESPIGA } from './stores.js';

const STORES = JSON.parse(readFileSync(new URL('../../../catalog-cms/src/seed/stores.json', import.meta.url), 'utf8')) as {
  slug: string;
  categories: { products: { sku: string }[] }[];
}[];
/** Every product of the store of the demo tenant. */
export const PRODUCTS = STORES.find(({ slug }) => slug === LA_ESPIGA.slug)?.categories.flatMap(({ products }) => products.map(({ sku }) => sku)) ?? [];
/** The highest number of units that the API accepts for a product. */
const MAX_UNITS = 9999;
/** Approved. The others are in apps/payment-service/README.md */
export const TEST_CARD = { number: '4242424242424242', cvc: '123', expiry: '12/40' };
/** The order reaches payment-service, and its payment comes back, with events. */
const EVENTS = { timeoutMs: 30_000, intervalMs: 500 };

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface Tokens {
  customer: string;
  owner: string;
}

/** Body of an order in La Espiga, the store of the demo tenant, whose id changes with each lab. */
export const orderOf = (tenantId: string, dropOff: GeoPoint, sku = LA_ESPIGA.sku): unknown => newOrderRequest(dropOff, { tenantId, sku });

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function send(method: 'GET' | 'POST' | 'PUT', path: string, token: string, body?: unknown, headers = {}): Promise<Answer> {
  const response = await fetch(`${required('BASE_URL')}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('json');
  return { status: response.status, body: isJson ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

function expectStatus(path: string, { status, body }: Answer, expected: number): Record<string, unknown> {
  if (status !== expected) throw new Error(`${path} returned ${status} ${String(body['code'] ?? '')}, expected ${expected}`);
  return body;
}

/** One request of the preparation: any answer other than the expected one ends the run. */
export async function call(path: string, token: string, expected: number, body?: unknown, headers = {}): Promise<Record<string, unknown>> {
  return expectStatus(path, await send(expected === 200 ? 'GET' : 'POST', path, token, body, headers), expected);
}

/** Leaves MAX_UNITS for sale of every product of the demo tenant. */
export async function fillStock(owner: string): Promise<void> {
  for (const sku of PRODUCTS) {
    const path = `/api/v1/inventory/${sku}`;
    expectStatus(path, await send('PUT', path, owner, { available: MAX_UNITS }), 200);
  }
}

/** Creates an order and gives its id. */
export async function createdOrder(token: string, body: unknown): Promise<string> {
  return String((await call('/api/v1/orders', token, 201, body, idempotencyHeader()))['orderId']);
}

/** The customer pays a new order: 404 until its event arrives. It ends when the order is PAID. */
export async function payOrder(customer: string, orderId: string): Promise<void> {
  const pay = () => send('POST', '/api/v1/payments', customer, { orderId, card: TEST_CARD });
  expectStatus('/api/v1/payments', await pollUntil(pay, ({ status }) => status !== 404, EVENTS), 201);
  const path = `/api/v1/orders/${orderId}`;
  const isPending = ({ status, body }: Answer) => status === 404 || (status === 200 && body['status'] === 'CREATED');
  const order = expectStatus(path, await pollUntil(() => send('GET', path, customer), (answer) => !isPending(answer), EVENTS), 200);
  if (order['status'] !== 'PAID') throw new Error(`The order ${orderId} is ${String(order['status'])} after its payment, expected PAID`);
}

/** Creates an order, pays it and accepts it: it only needs to be marked as ready. */
export async function acceptedOrder(tokens: Tokens, body: unknown): Promise<string> {
  const id = await createdOrder(tokens.customer, body);
  await payOrder(tokens.customer, id);
  await call(`/api/v1/orders/${id}/acceptance`, tokens.owner, 204);
  return id;
}

/**
 * Several of them, without going over a rate: Kong allows 100 requests/s to one address and route (ADR-010). Each one
 * is two writes and, while its events arrive, about two reads and one or two payments.
 */
export async function acceptedOrders(count: number, requestsPerSecond: number, create: () => Promise<string>): Promise<string[]> {
  const spacing = (1000 * 3) / requestsPerSecond;
  return Promise.all(Array.from({ length: count }, (_, i) => sleep(i * spacing).then(create)));
}
