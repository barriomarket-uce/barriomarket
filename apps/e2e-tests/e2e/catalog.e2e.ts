import { beforeAll, describe, expect, it } from 'vitest';

// The published catalog, from the Strapi of Compose to the client: catalog-cms, catalog-service, Redis and Kong
// (web profile). The other cases of this suite call the services directly; here the routes are part of the test.

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';

interface Store {
  slug: string;
  tenantId: string;
  open: boolean;
  deliveryFee: string;
}
interface Product {
  sku: string;
  price: string;
  photoUrl: string | null;
}

let token: string;

const get = (path: string, headers: Record<string, string> = { Authorization: `Bearer ${token}` }) => fetch(`${GATEWAY}${path}`, { headers });
async function read<Body>(path: string): Promise<Body> {
  const response = await get(path);
  expect(response.status, path).toBe(200);
  return (await response.json()) as Body;
}

beforeAll(async () => {
  const config = await get('/api/v1/config', {}).catch(() => undefined);
  if (!config?.ok) throw new Error(`Kong is not ready at ${GATEWAY}; start the Compose stack with the web profile (README.md)`);
  const { cognito } = (await config.json()) as { cognito: { endpoint: string; clientId: string } };
  const response = await fetch(new URL(cognito.endpoint, GATEWAY), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cognito.clientId,
      AuthParameters: { USERNAME: 'demo-customer', PASSWORD: process.env['DEMO_PASSWORD'] ?? 'barrio-local-1' },
    }),
  });
  token = ((await response.json()) as { AuthenticationResult: { AccessToken: string } }).AuthenticationResult.AccessToken;
});

describe('Catalog', () => {
  it('(k) lists the three stores, each one with its tenant', async () => {
    const { items } = await read<{ items: Store[] }>('/api/v1/stores');
    expect(items).toHaveLength(3);
    expect(new Set(items.map(({ tenantId }) => tenantId)).size).toBe(3);
    // Of 24 hours
    expect(items.find(({ slug }) => slug === 'la-espiga')).toMatchObject({ open: true, deliveryFee: '0.90' });
  });

  it('(l) reads a menu, one of its products and its photo, which needs no token', async () => {
    const { categories } = await read<{ categories: { name: string; products: Product[] }[] }>('/api/v1/stores/la-espiga/menu');
    expect(categories[0]?.name).toBe('Panes');
    const listed = categories[0]?.products.find(({ sku }) => sku === 'SKU-PAN-YUCA');
    expect(listed?.price).toMatch(/^\d+\.\d{2}$/);
    const { store, category, ...product } = await read<Product & { store: Store; category: { name: string } }>('/api/v1/products/SKU-PAN-YUCA');
    expect(product).toEqual(listed);
    expect([store.slug, category.name]).toEqual(['la-espiga', 'Panes']);

    const photo = await get(product.photoUrl ?? '', {});
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/webp');
    expect(photo.headers.get('cache-control')).toContain('immutable');
    expect((await photo.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  it('(m) asks for a token, and does not publish what is internal', async () => {
    for (const path of ['/api/v1/stores', '/api/v1/stores/la-espiga', '/api/v1/stores/la-espiga/menu', '/api/v1/products/SKU-PAN-YUCA']) {
      expect((await get(path, {})).status, path).toBe(401);
    }
    const notice = await fetch(`${GATEWAY}/internal/catalog/changes`, { method: 'POST', body: '{}' });
    // The web answers: nginx does not take a POST to a page that does not exist
    expect([404, 405]).toContain(notice.status);
    expect((await get('/api/v1/catalog/photos/..%2f..%2fpackage.json', {})).status).toBe(404);
  });
});
