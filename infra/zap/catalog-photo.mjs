// Name of the file of one published photo, for the scan of catalog-service (scripts/academy/zap-scan.sh, BM-56).
// The Authorization header comes in ZAP_AUTH_HEADER_VALUE and is never printed.
// Usage: node infra/zap/catalog-photo.mjs <http://gateway> <sku>
import { pathToFileURL } from 'node:url';

export async function photoOf(gateway, sku, authorization, request = fetch) {
  const response = await request(`${gateway}/api/v1/products/${encodeURIComponent(sku)}`, {
    headers: { authorization },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GET /api/v1/products/${sku} answered ${response.status}`);
  const { photoUrl } = await response.json();
  if (!photoUrl) throw new Error(`${sku} has no photo`);
  return decodeURIComponent(new URL(photoUrl, gateway).pathname.split('/').at(-1));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [gateway, sku] = process.argv.slice(2);
  try {
    console.log(await photoOf(gateway, sku, process.env.ZAP_AUTH_HEADER_VALUE ?? ''));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
