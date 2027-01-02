// The store whose stock ZAP reads as a customer (scripts/academy/zap-scan.sh, BM-67). It has to answer 200 with products
// before the scan: with a merchant (403) or a store that is not a UUID (400), the scan would test nothing.
// The Authorization header of the customer comes in ZAP_AUTH_HEADER_VALUE and is never printed.
// Usage: node infra/zap/store-stock.mjs <http://gateway>    prints the id of the store
import { pathToFileURL } from 'node:url';

const STORE = 'la-espiga';

/** Gives the id of the store, once the caller has read its stock. */
export async function readableStore(gateway, authorization, request = fetch) {
  const read = async (path) => {
    const response = await request(`${gateway}/api/v1${path}`, { headers: { authorization }, signal: AbortSignal.timeout(15_000) });
    if (response.status !== 200) throw new Error(`${path} answered ${response.status}, expected 200`);
    return response.json();
  };
  const { tenantId } = await read(`/stores/${STORE}`);
  const { items } = await read(`/inventory/stores/${tenantId}/availability`);
  if (!Array.isArray(items) || items.length === 0) throw new Error(`the store ${STORE} has no stock`);
  return tenantId;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(await readableStore(process.argv[2], process.env.ZAP_AUTH_HEADER_VALUE ?? ''));
  } catch (error) {
    console.error(`[store-stock] ${error.message}`);
    process.exitCode = 1;
  }
}
