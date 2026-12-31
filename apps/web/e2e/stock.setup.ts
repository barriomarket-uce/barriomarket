import { readFileSync } from 'node:fs';
import { localUrl, signIn } from '../scripts/order.mjs';

const SERVER = process.env.WEB_URL ?? 'http://localhost:8088';
const UNITS = 1000;
/** More than these tests buy. A store that has them stays as it is: the E2E of apps/e2e-tests may be counting its units */
const ENOUGH = 200;

interface TestStore {
  slug: string;
  categories: { products: { sku: string }[] }[];
}

/** The test stores have no stock when the stack is new: their owners put it, as in the "Stock" of a real store. */
export default async function fillTestStores(): Promise<void> {
  const stores = JSON.parse(readFileSync(new URL('../../e2e-tests/test-stores.json', import.meta.url), 'utf8')) as TestStore[];
  for (const { slug, categories } of stores) {
    const headers = { Authorization: `Bearer ${await signIn(SERVER, `owner-${slug}`)}`, 'Content-Type': 'application/json' };
    const response = await fetch(localUrl('/api/v1/inventory', SERVER), { headers });
    if (!response.ok) throw new Error(`GET /api/v1/inventory of ${slug} answered ${response.status}`);
    const { items } = (await response.json()) as { items: { sku: string; available: number }[] };
    for (const { sku } of categories.flatMap(({ products }) => products)) {
      if ((items.find((item) => item.sku === sku)?.available ?? 0) >= ENOUGH) continue;
      const answer = await fetch(localUrl(`/api/v1/inventory/${sku}`, SERVER), { method: 'PUT', headers, body: JSON.stringify({ available: UNITS }) });
      if (!answer.ok) throw new Error(`The stock of ${sku} answered ${answer.status}`);
    }
  }
}
