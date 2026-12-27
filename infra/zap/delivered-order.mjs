// The delivered order that ZAP uses (scripts/academy/zap-scan.sh, BM-50). DELIVERED is final: every command on it
// answers 409, so the scan reaches the order without changing it. "check" proves it afterwards.
// The Authorization header comes in ZAP_AUTH_HEADER_VALUE and is never printed.
// Usage: node infra/zap/delivered-order.mjs find <http://gateway>                    prints "<order id> <version>"
//        node infra/zap/delivered-order.mjs check <http://gateway> <order id> <version>
// Exit code: 0, 1 (error, or the order changed) or 3 (find: there is no delivered order).
import { pathToFileURL } from 'node:url';

async function read(url, authorization, request) {
  const response = await request(url, { headers: { authorization }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`GET ${new URL(url).pathname} answered ${response.status}`);
  return response.json();
}

/** The newest delivered order that the caller can read, or undefined. */
export async function findDelivered(gateway, authorization, request = fetch) {
  const { items } = await read(`${gateway}/api/v1/orders?status=DELIVERED&limit=1`, authorization, request);
  const order = items[0];
  if (order === undefined) return undefined;
  if (order.status !== 'DELIVERED' || !Number.isInteger(order.orderVersion)) throw new Error(`Order ${order.orderId} is not a delivered order with a version`);
  return { orderId: order.orderId, version: order.orderVersion };
}

/** Fails if the order is not the one that findDelivered returned. */
export async function checkUnchanged(gateway, authorization, { orderId, version }, request = fetch) {
  const order = await read(`${gateway}/api/v1/orders/${orderId}`, authorization, request);
  if (order.status !== 'DELIVERED' || order.orderVersion !== version) {
    throw new Error(`Order ${orderId} changed: DELIVERED version ${version} before, ${order.status} version ${order.orderVersion} now`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [action, gateway, orderId, version] = process.argv.slice(2);
  const authorization = process.env.ZAP_AUTH_HEADER_VALUE ?? '';
  try {
    if (action === 'find') {
      const order = await findDelivered(gateway, authorization);
      if (order) console.log(`${order.orderId} ${order.version}`);
      else process.exitCode = 3;
    } else if (action === 'check') {
      await checkUnchanged(gateway, authorization, { orderId, version: Number(version) });
    } else {
      throw new Error('expected find or check');
    }
  } catch (error) {
    console.error(`[delivered-order] ${error.message}`);
    process.exitCode = 1;
  }
}
