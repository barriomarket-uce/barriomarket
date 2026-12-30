// The order that ZAP pays (scripts/academy/zap-scan.sh, BM-61). It was already paid without this service, so every
// payment answers 409 and the scan charges nothing. This sends one before the scan and demands that answer: with the
// order of another customer (404) the scan would test nothing, and with an unpaid one it would charge.
// The Authorization header comes in ZAP_AUTH_HEADER_VALUE and is never printed.
// Usage: node infra/zap/payment-check.mjs <http://gateway> <order id>
import { pathToFileURL } from 'node:url';

/** The example of the specification: the test card that is approved. */
const CARD = { number: '4242424242424242', cvc: '123', expiry: '12/40' };

/** Fails unless the order belongs to the caller and cannot be charged. */
export async function checkNotPayable(gateway, authorization, orderId, request = fetch) {
  const response = await request(`${gateway}/api/v1/payments`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ orderId, card: CARD }),
    signal: AbortSignal.timeout(15_000),
  });
  const { code, reason } = await response.json().catch(() => ({}));
  if (response.status !== 409 || code !== 'ORDER_NOT_PAYABLE' || reason !== 'ALREADY_PAID') {
    throw new Error(`paying the order ${orderId} answered ${response.status} ${code ?? ''} ${reason ?? ''}, expected 409 ORDER_NOT_PAYABLE ALREADY_PAID`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [gateway, orderId] = process.argv.slice(2);
  try {
    await checkNotPayable(gateway, process.env.ZAP_AUTH_HEADER_VALUE ?? '', orderId);
  } catch (error) {
    console.error(`[payment-check] ${error.message}`);
    process.exitCode = 1;
  }
}
