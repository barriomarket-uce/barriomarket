// A purchase seen from outside, through Kong and with tokens: what the customer pays and what the owner has left. For the
// cases of e2e/ and expiry/.
import { expect } from 'vitest';
import { REUSE_AREA } from '../lib/config.js';
import { signInAt } from '../lib/gateway-session.js';
import { randomPoint } from '../lib/geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../lib/http.js';
import { idempotencyHeader, newOrderRequest } from '../lib/order-client.js';
import { pollUntil, type OrderView } from '../lib/order-query-client.js';
import { cardOf, CARDS } from '../lib/payment-client.js';
import { REUSE_STORE, STOCK_STORE } from '../lib/stores.js';

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
/** The state before the first case, relative to the project */
export const BASELINE = 'reports/consistency-baseline.json';
/** Of e2e-reuse. Only these cases buy it, so its units are the ones that they expect */
export const SKU = 'SKU-E2E-REUSE-TORTA';
/** The products whose stock a test adjusts after BASELINE, also one of the web. The units of any other one are compared */
export const ADJUSTED = new Set([SKU, 'SKU-APLANCHADO', ...STOCK_STORE.skus]);
const EVENT_TIMEOUT_MS = 20_000;

const USERS = ['demo-customer', 'demo-customer-2', 'owner-e2e-reuse', 'staff-e2e-reuse'] as const;
export type User = (typeof USERS)[number];
export interface Shortage {
  productId: string;
  requested: number;
  available: number;
}
interface Payment {
  code: string;
  paymentId: string;
  reason?: string;
}
type Units = { onHand: number; reserved: number; available: number };

const tokens = {} as Record<User, string>;
export async function signInUsers(): Promise<void> {
  for (const user of USERS) tokens[user] = await signInAt(GATEWAY, user);
}

const send = <T>(as: User, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, headers = {}): Promise<ApiResponse<T>> =>
  sendJson<T>(method, `${GATEWAY}/api/v1${path}`, { Authorization: `Bearer ${tokens[as]}`, ...headers }, body);

export function order(quantity: number, as: User = 'demo-customer', key = idempotencyHeader()): Promise<ApiResponse<{ orderId: string; shortages: Shortage[] } & ProblemDetail>> {
  const body = { ...newOrderRequest(randomPoint(REUSE_AREA), REUSE_STORE), lines: [{ productId: SKU, quantity }] };
  return send(as, 'POST', '/orders', body, key);
}
export async function buy(quantity = 2): Promise<string> {
  const created = await order(quantity);
  expect(created.status, 'POST /api/v1/orders').toBe(201);
  return created.body?.orderId ?? '';
}
/** The 404 of a new order is repeated. */
export const pay = (orderId: string, number: string = CARDS.approved) =>
  pollUntil(() => send<Payment>('demo-customer', 'POST', '/payments', { orderId, card: cardOf(number) }), ({ status }) => status !== 404, { timeoutMs: EVENT_TIMEOUT_MS });
export async function move(as: User, orderId: string, step: string, body?: unknown): Promise<void> {
  expect((await send(as, 'POST', `/orders/${orderId}/${step}`, body)).status, step).toBe(204);
}

export async function untilOrder(orderId: string, status: string, timeoutMs = EVENT_TIMEOUT_MS, as: User = 'demo-customer'): Promise<OrderView> {
  const { body } = await pollUntil(() => send<OrderView>(as, 'GET', `/orders/${orderId}`), (answer) => answer.body?.status === status, { timeoutMs, intervalMs: 250 });
  expect(body?.status, `order ${orderId}`).toBe(status);
  return body as OrderView;
}
export const readPayment = (orderId: string) => send<Payment>('demo-customer', 'GET', `/payments/${orderId}`);
export async function untilPayment(orderId: string, code: string, timeoutMs = EVENT_TIMEOUT_MS): Promise<Payment> {
  const { body } = await pollUntil(() => readPayment(orderId), (answer) => answer.body?.code === code, { timeoutMs, intervalMs: 250 });
  expect(body?.code, `payment of ${orderId}`).toBe(code);
  return body as Payment;
}

export async function units(): Promise<Units> {
  const { body } = await send<{ items: ({ sku: string } & Units)[] }>('owner-e2e-reuse', 'GET', '/inventory');
  const { onHand = -1, reserved = -1, available = -1 } = body?.items.find(({ sku }) => sku === SKU) ?? {};
  return { onHand, reserved, available };
}
/** The units travel with the events of the order. */
export async function untilUnits(onHand: number, reserved: number, timeoutMs = EVENT_TIMEOUT_MS): Promise<void> {
  const expected = { onHand, reserved, available: onHand - reserved };
  expect(await pollUntil(units, (now) => now.onHand === onHand && now.reserved === reserved, { timeoutMs, intervalMs: 250 })).toEqual(expected);
}
export async function setAvailable(available: number): Promise<void> {
  expect((await send('owner-e2e-reuse', 'PUT', `/inventory/${SKU}`, { available })).status, 'PUT stock').toBe(200);
}
