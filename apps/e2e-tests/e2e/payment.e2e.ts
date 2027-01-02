import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { DISPATCH_AREA } from '../src/lib/config.js';
import { signInAt } from '../src/lib/gateway-session.js';
import { randomPoint } from '../src/lib/geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../src/lib/http.js';
import { idempotencyHeader, newOrderRequest } from '../src/lib/order-client.js';
import { pollUntil, type OrderView } from '../src/lib/order-query-client.js';
import { cardOf, CARDS } from '../src/lib/payment-client.js';

// The customer pays their order with a card (BM-61), through Kong and with the tokens of the issuer of Compose. The
// races and the crashes are in the integration tests of payment-service. What the payment does to the order and to the
// stock is in purchase.e2e.ts.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const PAYMENTS = '/api/v1/payments';
const ORDERS = '/api/v1/orders';
/** The order reaches payment-service with its event. */
const EVENT_TIMEOUT_MS = 15_000;
/** The first look at a payment without an answer comes 8 s after it started. */
const RESOLVE_TIMEOUT_MS = 30_000;

const { approved: APPROVED, declined: DECLINED, insufficientFunds: INSUFFICIENT_FUNDS, noAnswer: NO_ANSWER } = CARDS;

const USERS = ['demo-customer', 'demo-customer-2', 'demo-owner', 'demo-staff', 'demo-courier'] as const;
type User = (typeof USERS)[number];
interface Payment {
  code: string;
  reason?: string;
  paymentId: string;
  orderId: string;
  amount: string;
  currency: string;
}
type Answer = ApiResponse<Payment & ProblemDetail>;

const tokens = {} as Record<User, string>;

function send<T>(as: User | undefined, method: 'GET' | 'POST', path: string, body?: unknown, headers = {}): Promise<ApiResponse<T>> {
  return sendJson<T>(method, `${GATEWAY}${path}`, { ...(as && { Authorization: `Bearer ${tokens[as]}` }), ...headers }, body);
}

const payOnce = (orderId: string, number: string, as: User | undefined = 'demo-customer'): Promise<Answer> =>
  send(as, 'POST', PAYMENTS, { orderId, card: cardOf(number) });
const read = (orderId: string, as: User = 'demo-customer'): Promise<Answer> => send(as, 'GET', `${PAYMENTS}/${orderId}`);
const summary = ({ status, body }: Answer) => [status, body?.code];

/** As the web will do: right after the order is created, the 404 is repeated. */
const pay = (orderId: string, number: string) =>
  pollUntil(() => payOnce(orderId, number), ({ status }) => status !== 404, { timeoutMs: EVENT_TIMEOUT_MS });
async function untilCode(orderId: string, code: string, timeoutMs = EVENT_TIMEOUT_MS): Promise<Answer> {
  const answer = await pollUntil(() => read(orderId), ({ body }) => body?.code === code, { timeoutMs });
  expect(summary(answer)).toEqual([200, code]);
  return answer;
}

async function buy(): Promise<string> {
  const created = await send<{ orderId: string }>('demo-customer', 'POST', ORDERS, newOrderRequest(randomPoint(DISPATCH_AREA)), idempotencyHeader());
  expect(created.status).toBe(201);
  return created.body?.orderId ?? '';
}
async function move(as: User, orderId: string, step: string, body?: unknown): Promise<void> {
  expect((await send(as, 'POST', `${ORDERS}/${orderId}/${step}`, body)).status, step).toBe(204);
}
const orderOf = (orderId: string) =>
  pollUntil(() => send<OrderView>('demo-customer', 'GET', `${ORDERS}/${orderId}`), ({ status }) => status === 200, { timeoutMs: EVENT_TIMEOUT_MS });

const orderIs = (orderId: string, status: string) =>
  pollUntil(() => orderOf(orderId), ({ body }) => body?.status === status, { timeoutMs: EVENT_TIMEOUT_MS });

beforeAll(async () => {
  for (const user of USERS) tokens[user] = await signInAt(GATEWAY, user);
});

describe('Payment of an order', () => {
  it('(z) the customer pays the total of the order once, however many times they ask', async () => {
    const orderId = await buy();
    const paid = await pay(orderId, APPROVED);
    expect(summary(paid)).toEqual([201, 'PAYMENT_APPROVED']);
    const { body: order } = await orderOf(orderId);
    expect([paid.body?.orderId, paid.body?.amount, paid.body?.currency]).toEqual([orderId, order?.total, 'USD']);

    // At once, and with a card that would be declined
    const again = await Promise.all([APPROVED, APPROVED, DECLINED, APPROVED].map((card) => payOnce(orderId, card)));
    for (const answer of [...again, await read(orderId)]) {
      expect(summary(answer)).toEqual([200, 'PAYMENT_APPROVED']);
      expect(answer.body?.paymentId).toBe(paid.body?.paymentId);
    }
  });

  it('(aa) after a decline another card can be tried, and only the test cards are accepted', async () => {
    const orderId = await buy();
    expect(summary(await pay(orderId, DECLINED))).toEqual([402, 'CARD_DECLINED']);
    expect(summary(await read(orderId))).toEqual([200, 'CARD_DECLINED']);
    expect(summary(await payOnce(orderId, INSUFFICIENT_FUNDS))).toEqual([402, 'INSUFFICIENT_FUNDS']);

    const other = await payOnce(orderId, '5105 1051 0510 5100');
    expect(summary(other)).toEqual([422, 'TEST_CARDS_ONLY']);
    expect(JSON.stringify(other.body)).not.toContain('5100');
    expect(summary(await send('demo-customer', 'POST', PAYMENTS, { orderId }))).toEqual([400, 'INVALID_REQUEST']);

    expect(summary(await payOnce(orderId, '4242 4242 4242 4242'))).toEqual([201, 'PAYMENT_APPROVED']);
  });

  it('(ab) nobody else pays or reads it, and an order of another customer looks like one that does not exist', async () => {
    const orderId = await buy();
    expect((await pay(orderId, APPROVED)).status).toBe(201);
    const unknown = randomUUID();
    for (const request of [(id: string) => payOnce(id, APPROVED, 'demo-customer-2'), (id: string) => read(id, 'demo-customer-2')]) {
      const [theirs, none] = [await request(orderId), await request(unknown)];
      expect(summary(theirs)).toEqual([404, 'ORDER_NOT_FOUND']);
      expect(theirs).toEqual(none);
    }
    for (const user of ['demo-owner', 'demo-staff', 'demo-courier'] as const) {
      expect((await payOnce(orderId, APPROVED, user)).status, user).toBe(403);
      expect((await read(orderId, user)).status, user).toBe(403);
    }
    expect((await send(undefined, 'GET', `${PAYMENTS}/${orderId}`)).status).toBe(401);
    expect((await send(undefined, 'POST', PAYMENTS, {})).status).toBe(401);
  });

  it('(ac) an order that is cancelled or rejected is refunded, and cannot be paid any more', { timeout: 90_000 }, async () => {
    const cancelled = await buy();
    const { body: charge } = await pay(cancelled, APPROVED);
    await move('demo-customer', cancelled, 'cancellation', { reason: 'E2E' });
    const refunded = await untilCode(cancelled, 'PAYMENT_REFUNDED');
    expect([refunded.body?.paymentId, refunded.body?.amount]).toEqual([charge?.paymentId, charge?.amount]);

    const rejected = await buy();
    await pay(rejected, APPROVED);
    await orderIs(rejected, 'PAID');
    await move('demo-staff', rejected, 'rejection', { reason: 'E2E' });
    await untilCode(rejected, 'PAYMENT_REFUNDED');

    // Nothing to refund: it was cancelled before anyone paid it
    const unpaid = await buy();
    await move('demo-customer', unpaid, 'cancellation', { reason: 'E2E' });
    for (const [orderId, reason] of [[cancelled, 'CANCELLED'], [rejected, 'REJECTED']] as const) {
      const answer = await payOnce(orderId, APPROVED);
      expect([...summary(answer), answer.body?.reason]).toEqual([409, 'ORDER_NOT_PAYABLE', reason]);
    }
    // Its two events may not have arrived, or the second one arrives during the charge, which is a 409 with an attempt
    // (ADR-017): whatever happens, it ends without money
    const late = await pay(unpaid, APPROVED);
    if (late.status === 409) expect(late.body?.code).toBe('ORDER_NOT_PAYABLE');
    const attempt = await read(unpaid);
    if (late.status === 409 && attempt.status === 404) expect(summary(attempt)).toEqual([404, 'PAYMENT_NOT_FOUND']);
    else await untilCode(unpaid, 'PAYMENT_REFUNDED');
  });

  it('(ad) a card that gives no answer leaves the payment in process, and it is resolved without the customer', { timeout: 60_000 }, async () => {
    const orderId = await buy();
    const unanswered = await pay(orderId, NO_ANSWER);
    expect(summary(unanswered)).toEqual([202, 'PAYMENT_IN_PROGRESS']);
    expect(summary(await payOnce(orderId, APPROVED))).toEqual([202, 'PAYMENT_IN_PROGRESS']);
    const resolved = await untilCode(orderId, 'PAYMENT_APPROVED', RESOLVE_TIMEOUT_MS);
    expect(resolved.body?.paymentId).toBe(unanswered.body?.paymentId);
  });
});
