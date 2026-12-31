// The order that ZAP pays (scripts/academy/zap-scan.sh, BM-62): an order that its customer cancelled without paying.
// CANCELLED is final, so every payment answers 409 and the scan charges nothing. This creates it, cancels it, and pays
// it with the card that is declined until payment-service knows of the cancellation: no money moves in any case, not
// even if something is wrong. With the order of another customer (404) the scan would test nothing.
// The Authorization header of the customer comes in ZAP_AUTH_HEADER_VALUE and is never printed.
// Usage: node infra/zap/unpayable-order.mjs <http://gateway>    prints the order id
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const STORE = 'la-espiga';
const DECLINED = { number: '4000000000000002', cvc: '123', expiry: '12/40' };
/** Until the events of the order reach payment-service: it is not known (404), and then it can still be paid (402). */
const EVENTS_MS = 30_000;
const PAUSE_MS = 500;

/** Gives the id of an order of the caller that cannot be paid. */
export async function createUnpayable(gateway, authorization, { request = fetch, eventsMs = EVENTS_MS, pauseMs = PAUSE_MS } = {}) {
  const send = (path, body, headers = {}) =>
    request(`${gateway}/api/v1${path}`, {
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
      headers: { authorization, ...(body && { 'content-type': 'application/json' }), ...headers },
      signal: AbortSignal.timeout(15_000),
    });
  const need = async (path, expected, response) => {
    if (response.status !== expected) throw new Error(`${path} answered ${response.status}, expected ${expected}`);
    return expected === 204 ? {} : response.json();
  };

  const { tenantId, location } = await need(`/stores/${STORE}`, 200, await send(`/stores/${STORE}`));
  const order = { tenantId, lines: [{ productId: 'SKU-PAN-YUCA', quantity: 1 }], deliveryAddress: { street: 'ZAP', lat: location.lat, lon: location.lon } };
  const { orderId } = await need('/orders', 201, await send('/orders', order, { 'idempotency-key': randomUUID() }));
  await need('the cancellation', 204, await send(`/orders/${orderId}/cancellation`, { reason: 'Security scan' }));

  const end = Date.now() + eventsMs;
  for (;;) {
    const response = await send('/payments', { orderId, card: DECLINED });
    const { code, reason } = await response.json().catch(() => ({}));
    if (response.status === 409 && code === 'ORDER_NOT_PAYABLE' && reason === 'CANCELLED') return orderId;
    const isPending = (response.status === 404 && code === 'ORDER_NOT_FOUND') || (response.status === 402 && code === 'CARD_DECLINED');
    if (!isPending || Date.now() >= end) {
      throw new Error(`paying the order ${orderId} answered ${[response.status, code, reason].filter(Boolean).join(' ')}, expected 409 ORDER_NOT_PAYABLE CANCELLED`);
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(await createUnpayable(process.argv[2], process.env.ZAP_AUTH_HEADER_VALUE ?? ''));
  } catch (error) {
    console.error(`[unpayable-order] ${error.message}`);
    process.exitCode = 1;
  }
}
