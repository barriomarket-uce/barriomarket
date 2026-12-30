import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { sign } from '../../src/change-notice';
import { READ_ACTIONS } from '../../src/read-token';
import { NOTICE_KEY, Panel, publicFolder, query, READ_TOKEN, startDatabase, StrapiProcess } from './environment';

// What catalog-service needs from Strapi. The token depends on the inside of Strapi: an update that changes it fails here.
describe('link with catalog-service', () => {
  let database: StartedTestContainer;
  let folder: ReturnType<typeof publicFolder>;
  let strapi: StrapiProcess;
  let panel: Panel;
  let receiver: Server;
  let notices: { changes: number; signed: boolean }[] = [];

  const start = async (env?: Record<string, string>) => {
    await strapi?.kill();
    const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
    strapi = await StrapiProcess.start({ database, publicDir: folder.path, env: { CATALOG_SERVICE_URL: url, ...env } });
  };
  const get = async (path: string, token = READ_TOKEN) => {
    const response = await fetch(`${strapi.url}${path}`, { headers: { authorization: `Bearer ${token}` } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  // Strapi creates two more by itself on its first start, with random values
  const storedTokens = () =>
    query<{ id: number; access_key: string; encrypted_key: string | null }>(
      database,
      "SELECT id, access_key, encrypted_key FROM catalog.strapi_api_tokens WHERE name = 'catalog-service' ORDER BY id",
    );

  beforeAll(async () => {
    receiver = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        const signature = sign(NOTICE_KEY, String(request.headers['x-catalog-timestamp']), body);
        notices.push({ changes: JSON.parse(body).changes, signed: request.headers['x-catalog-signature'] === signature });
        response.writeHead(204).end();
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    database = await startDatabase();
    folder = publicFolder();
    await start();
    panel = await Panel.signIn(strapi);
  });
  afterAll(async () => {
    await strapi?.kill();
    folder?.remove();
    receiver?.close();
    await database?.stop();
  });
  beforeEach(() => {
    notices = [];
  });

  test('does not start without what it shares with catalog-service', async () => {
    const failed = await StrapiProcess.spawn({ database, publicDir: folder.path, env: { CATALOG_READ_TOKEN: undefined } });
    expect(await failed.waitForExit()).not.toBe(0);
    expect(failed.log).toContain('CATALOG_READ_TOKEN is missing');
  });

  test('the token reads the published catalog, with the relations and the photos', async () => {
    const stores = await get('/api/stores?populate[location]=true&populate[schedule][populate]=*');
    expect(stores.status, JSON.stringify(stores.body)).toBe(200);
    expect(stores.body.data).toHaveLength(3);
    expect(stores.body.data[0]).toMatchObject({ tenantId: expect.any(String), location: { lat: expect.any(Number) }, schedule: { monday: expect.any(Array) } });

    const categories = await get('/api/categories?populate[store][fields][0]=slug');
    expect(categories.body.data).toHaveLength(13);
    for (const { store } of categories.body.data) expect(store.documentId).toEqual(expect.any(String));

    const products = await get('/api/products?populate[category][fields][0]=name&populate[photo][fields][0]=url&populate[photo][fields][1]=updatedAt&pagination[pageSize]=100');
    expect(products.body.data).toHaveLength(32);
    for (const { category, photo } of products.body.data) {
      expect(category.documentId).toEqual(expect.any(String));
      expect(photo.url).toMatch(/^\/uploads\/.+\.webp$/);
    }
  });

  test('the token does nothing else', async () => {
    const permissions = await query<{ action: string }>(database, 'SELECT action FROM catalog.strapi_api_token_permissions');
    expect(permissions.map(({ action }) => action).sort()).toEqual([...READ_ACTIONS].sort());
    expect((await get('/api/upload/files')).status).toBe(403);
    expect((await get('/content-manager/collection-types/api::product.product')).status).toBe(401);
    expect((await get('/admin/users')).status).toBe(401);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${strapi.url}/api/stores`, { method, headers: { authorization: `Bearer ${READ_TOKEN}` } });
      expect(response.status, method).toBeGreaterThanOrEqual(400);
    }
  });

  test('a restart keeps the token, and another value replaces it', async () => {
    const before = await storedTokens();
    expect(before).toHaveLength(1);
    expect(before[0].encrypted_key).toBeNull();
    // Only its hash is in the database
    expect(before[0].access_key).not.toContain(READ_TOKEN);

    await start();
    expect(strapi.log).not.toContain('Read token of catalog-service registered');
    expect(await storedTokens()).toEqual(before);

    const other = randomBytes(24).toString('hex');
    await start({ CATALOG_READ_TOKEN: other });
    expect(await storedTokens()).toHaveLength(1);
    expect((await get('/api/stores')).status).toBe(401);
    expect((await get('/api/stores', other)).status).toBe(200);

    await start();
    expect((await get('/api/stores')).status).toBe(200);
    expect((await get('/api/stores', other)).status).toBe(401);
    expect(strapi.log).not.toContain(READ_TOKEN);
    panel = await Panel.signIn(strapi);
  });

  test('every change of the three types is told, signed', async () => {
    const told = async (name: string, change: () => Promise<{ status: number; body: unknown }>) => {
      // What is left of the previous change
      await new Promise((resolve) => setTimeout(resolve, 200));
      notices = [];
      const { status, body } = await change();
      expect(status, `${name}: ${JSON.stringify(body)}`).toBeLessThan(300);
      await vi.waitFor(() => expect(notices.length, name).toBeGreaterThan(0), { timeout: 5000 });
      expect(notices.every(({ signed }) => signed), name).toBe(true);
    };
    const { documentId: store } = await panel.find('store', 'slug', 'el-vecino');
    await told('edit a store', () => panel.update('store', store, { deliveryFee: 1.3 }));
    await told('publish a store', () => panel.publish('store', store));
    await told('unpublish a store', () => panel.unpublish('store', store));
    await told('publish it again', () => panel.publish('store', store));

    const { documentId: category } = await panel.find('category', 'name', 'Despensa');
    await told('edit a category', () => panel.update('category', category, { position: 9 }));
    await told('create a category', () => panel.create('category', { name: 'Nueva', position: 10, store: { connect: [{ documentId: store }] } }));
    const { documentId: extra } = await panel.find('category', 'name', 'Nueva');
    await told('delete a category', () => panel.delete('category', extra));

    const { documentId: bread } = await panel.find('product', 'sku', 'SKU-PAN-AGUA');
    const { documentId: coffee } = await panel.find('product', 'sku', 'SKU-CAFE');
    await told('publish a product', () => panel.publish('product', bread, { price: 0.3 }));
    await told('publish several', () => panel.bulkPublish('product', [bread, coffee]));
    await told('unpublish several', () =>
      panel.request('POST', '/content-manager/collection-types/api::product.product/actions/bulkUnpublish', { documentIds: [bread, coffee] }),
    );
    await told('delete several', () =>
      panel.request('POST', '/content-manager/collection-types/api::product.product/actions/bulkDelete', { documentIds: [coffee] }),
    );
    await told('delete one', () => panel.delete('product', bread));
  });

  test('a refused change is not told, and the editor does not wait for catalog-service', async () => {
    const { documentId } = await panel.find('product', 'sku', 'SKU-LIMONADA');
    await new Promise((resolve) => setTimeout(resolve, 200));
    notices = [];
    expect((await panel.publish('product', documentId, { price: -1 })).status).toBe(400);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(notices).toEqual([]);

    // Nobody listens: the notice fails six times, and the publication has already answered
    await start({ CATALOG_SERVICE_URL: 'http://127.0.0.1:9' });
    panel = await Panel.signIn(strapi);
    expect((await panel.publish('product', documentId, { price: 1.6 })).status).toBe(200);
    await strapi.waitForLog('catalog-service was not told about');
    expect(strapi.log).not.toContain(NOTICE_KEY);
  });
});
