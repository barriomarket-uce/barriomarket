import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Panel, type PanelResponse, publicFolder, query, startDatabase, StrapiProcess } from './environment';

const slot = (opensAt: string, closesAt: string) => ({ opensAt, closesAt });
const NEW_TENANT = '9b1d5a50-7c36-4e0f-9f4c-0a1b2c3d4e5f';

describe('panel', () => {
  let database: StartedTestContainer;
  let folder: ReturnType<typeof publicFolder>;
  let strapi: StrapiProcess;
  let panel: Panel;

  beforeAll(async () => {
    database = await startDatabase();
    folder = publicFolder();
    strapi = await StrapiProcess.start({ database, publicDir: folder.path });
    panel = await Panel.signIn(strapi);
  });

  afterAll(async () => {
    await strapi?.kill();
    folder?.remove();
    await database?.stop();
  });

  /** The change is refused, and the error names the field. */
  const expectRejected = ({ status, body }: PanelResponse, ...fields: string[]) => {
    expect(status, JSON.stringify(body)).toBe(400);
    expect(body.error.details.errors.map(({ path }: { path: string[] }) => path.join('.'))).toEqual(fields);
  };
  const categoryOf = async (sku: string) => {
    const [row] = await query<{ document_id: string }>(
      database,
      `SELECT c.document_id FROM catalog.products p JOIN catalog.products_category_lnk l ON l.product_id = p.id
       JOIN catalog.categories c ON c.id = l.category_id WHERE p.sku = $1 LIMIT 1`,
      [sku],
    );
    return { connect: [{ documentId: row.document_id }] };
  };
  const newProduct = async (data: object) => panel.create('product', { name: 'Prueba', price: 1, ...data });
  const publishedPrice = async (sku: string) =>
    (
      await query<{ price: number }>(
        database,
        'SELECT price::float AS price FROM catalog.products WHERE sku = $1 AND published_at IS NOT NULL',
        [sku],
      )
    )[0]?.price;

  test('an anonymous request reads nothing', async () => {
    for (const type of ['stores', 'categories', 'products']) {
      expect((await fetch(`${strapi.url}/api/${type}`)).status).toBe(401);
      expect((await fetch(`${strapi.url}/api/${type}`, { headers: { authorization: 'Bearer made-up' } })).status).toBe(401);
    }
    expect((await fetch(`${strapi.url}/content-manager/collection-types/api::product.product`)).status).toBe(401);
    // Nobody can register as an administrator
    const register = await fetch(`${strapi.url}/admin/register-admin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'other@barriomarket.test', firstname: 'Other', password: 'Other-Password-1' }),
    });
    expect(register.status).toBe(400);
  });

  test('the fields of the panel are in Spanish', async () => {
    const { body } = await panel.request('GET', '/content-manager/content-types/api::store.store/configuration');
    expect(body.data.contentType.metadatas.deliveryFee.edit.label).toBe('Costo de envío (USD)');
    expect(body.data.components['catalog.weekly-schedule'].metadatas.monday.edit.label).toBe('Lunes');
  });

  test('a product edited and published again is not a duplicate of itself', async () => {
    const { documentId } = await panel.find('product', 'sku', 'SKU-PAN-YUCA');
    for (const price of [0.4, 0.45]) {
      expect((await panel.update('product', documentId, { price })).status).toBe(200);
      expect((await panel.publish('product', documentId)).status).toBe(200);
      expect(await publishedPrice('SKU-PAN-YUCA')).toBe(price);
    }
    expect((await panel.publish('product', documentId, { sku: 'SKU-PAN-YUCA', price: 0.5 })).status).toBe(200);
  });

  test('refuses a wrong price, also in a draft, and keeps the previous one', async () => {
    const { documentId } = await panel.find('product', 'sku', 'SKU-QUESADILLA');
    for (const price of [1.105, 0, -1]) expectRejected(await panel.update('product', documentId, { price }), 'price');
    expectRejected(await panel.publish('product', documentId, { price: 1.999 }), 'price');
    expect((await panel.read('product', documentId)).price).toBe(1.1);
    expect(await publishedPrice('SKU-QUESADILLA')).toBe(1.1);
  });

  test('a SKU is unique against the drafts and the published versions', async () => {
    expectRejected(await newProduct({ sku: 'SKU-LIMONADA' }), 'sku');
    expect((await newProduct({ sku: 'SKU-BORRADOR' })).status).toBe(201);
    expectRejected(await newProduct({ sku: 'SKU-BORRADOR' }), 'sku');
    expect(await query(database, `SELECT id FROM catalog.products WHERE sku = 'SKU-BORRADOR'`)).toHaveLength(1);

    // The draft has another SKU, but the published version still uses the old one
    const { documentId } = await panel.find('product', 'sku', 'SKU-ARROZ-LECHE');
    expect((await panel.update('product', documentId, { sku: 'SKU-ARROZ-LECHE-2' })).status).toBe(200);
    expectRejected(await newProduct({ sku: 'SKU-ARROZ-LECHE' }), 'sku');
    expect((await panel.update('product', documentId, { sku: 'SKU-ARROZ-LECHE' })).status).toBe(200);
  });

  test('a copy needs its own SKU', async () => {
    const { documentId } = await panel.find('product', 'sku', 'SKU-JUGO-NARANJILLA');
    expectRejected(await panel.clone('product', documentId, {}), 'sku');
    expect((await panel.clone('product', documentId, { sku: 'SKU-JUGO-COPIA' })).status).toBeLessThan(300);
  });

  test('publishing checks the whole stored draft', async () => {
    const { body } = await newProduct({ sku: 'SKU-INCOMPLETO', price: null });
    expect(body.data.price).toBeNull();
    const { documentId } = body.data;
    expectRejected(await panel.publish('product', documentId), 'category', 'price');
    // A partial change does not complain about what it does not carry
    expect((await panel.update('product', documentId, { description: 'Falta el precio' })).status).toBe(200);
    expect((await panel.update('product', documentId, { price: 2.5 })).status).toBe(200);
    expectRejected(await panel.publish('product', documentId), 'category');
    expect((await panel.publish('product', documentId, { category: await categoryOf('SKU-CAFE') })).status).toBe(200);
    expect(await publishedPrice('SKU-INCOMPLETO')).toBe(2.5);
  });

  test('several products at once: all of them, or none', async () => {
    const category = await categoryOf('SKU-CAFE');
    const ids: string[] = [];
    for (const [sku, data] of [['SKU-LOTE-1', { category }], ['SKU-LOTE-2', { category }], ['SKU-LOTE-3', {}]] as const) {
      ids.push((await newProduct({ sku, ...data })).body.data.documentId);
    }
    expectRejected(await panel.bulkPublish('product', ids), 'category');
    expect(await publishedPrice('SKU-LOTE-1')).toBeUndefined();

    const { status, body } = await panel.bulkPublish('product', ids.slice(0, 2));
    expect(status, JSON.stringify(body)).toBe(200);
    expect(await publishedPrice('SKU-LOTE-1')).toBe(1);
    expect(await publishedPrice('SKU-LOTE-2')).toBe(1);
  });

  test('refuses a wrong store', async () => {
    const { documentId } = await panel.find('store', 'slug', 'la-cuchara');
    const store = await panel.read('store', documentId);
    const change = (data: object) => panel.update('store', documentId, data);

    expectRejected(await change({ deliveryFee: -1 }), 'deliveryFee');
    expectRejected(await change({ deliveryFee: 1.255 }), 'deliveryFee');
    expectRejected(await change({ location: { ...store.location, lat: 91 } }), 'location.lat');
    expectRejected(await change({ slug: 'la-espiga' }), 'slug');
    expectRejected(await change({ tenantId: 'la-cuchara' }), 'tenantId');
    expectRejected(
      await change({ schedule: { ...store.schedule, monday: [slot('08:00', '12:00'), slot('11:00', '16:00')] } }),
      'schedule.monday.1.opensAt',
    );
    expectRejected(await change({ schedule: { ...store.schedule, friday: [slot('22:00', '02:00')] } }), 'schedule.friday.0.closesAt');
    // Half of a slot: only together with the stored half is it wrong
    const [monday] = store.schedule.monday;
    expectRejected(
      await change({ schedule: { id: store.schedule.id, monday: [{ id: monday.id, closesAt: '10:00' }] } }),
      'schedule.monday.0.closesAt',
    );
    expect(await panel.read('store', documentId)).toMatchObject({ slug: 'la-cuchara', schedule: store.schedule, location: store.location });
  });

  test('a new store: a draft can wait, and publishing needs all of it', async () => {
    const { status, body } = await panel.create('store', { name: 'Tienda nueva', slug: 'tienda-nueva' });
    expect(status, JSON.stringify(body)).toBe(201);
    const { documentId } = body.data;
    expectRejected(await panel.publish('store', documentId), 'tenantId', 'neighbourhood', 'location', 'deliveryFee', 'schedule');
    const complete = {
      tenantId: NEW_TENANT,
      neighbourhood: 'Quito',
      location: { lat: -0.18, lon: -78.47 },
      deliveryFee: 0,
      schedule: { friday: [slot('22:00', '24:00')], saturday: [slot('00:00', '02:00'), slot('09:00', '13:00')] },
    };
    const published = await panel.publish('store', documentId, complete);
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(await panel.read('store', documentId, 'published')).toMatchObject({
      location: complete.location,
      schedule: { friday: complete.schedule.friday, saturday: complete.schedule.saturday, sunday: [] },
    });
  });

  test('a store published again keeps its categories and products', async () => {
    const attached = () =>
      query(
        database,
        `SELECT s.published_at IS NOT NULL AS published, count(DISTINCT c.id)::int AS categories, count(DISTINCT p.document_id)::int AS products
         FROM catalog.stores s JOIN catalog.categories_store_lnk cs ON cs.store_id = s.id JOIN catalog.categories c ON c.id = cs.category_id
         JOIN catalog.products_category_lnk pc ON pc.category_id = c.id JOIN catalog.products p ON p.id = pc.product_id
         WHERE s.slug = 'el-vecino' GROUP BY 1 ORDER BY 1`,
      );
    const before = await attached();
    expect(before).toEqual([
      { published: false, categories: 4, products: 10 },
      { published: true, categories: 4, products: 10 },
    ]);

    const { documentId } = await panel.find('store', 'slug', 'el-vecino');
    for (const deliveryFee of [1.3, 1.35]) {
      expect((await panel.publish('store', documentId, { deliveryFee })).status).toBe(200);
      expect(await attached()).toEqual(before);
    }
    const { status } = await panel.request('POST', `/content-manager/collection-types/api::store.store/${documentId}/actions/unpublish`, {});
    expect(status).toBe(200);
    expect((await panel.publish('store', documentId)).status).toBe(200);
    // The way back, from each category to its store
    const [category] = await query<{ document_id: string }>(
      database,
      `SELECT DISTINCT c.document_id FROM catalog.categories c WHERE c.name = 'Despensa'`,
    );
    const store = await panel.request(
      'GET',
      `/content-manager/relations/api::category.category/${category.document_id}/store?status=published`,
    );
    expect(JSON.stringify(store.body)).toContain(documentId);
    expect(await attached()).toEqual(before);
  });

  test('takes images only', async () => {
    const send = (bytes: Uint8Array, name: string, type: string) => {
      const form = new FormData();
      form.append('files', new Blob([new Uint8Array(bytes)], { type }), name);
      return panel.request('POST', '/upload', form);
    };
    const photo = readFileSync(join(import.meta.dirname, '../../src/seed/photos/cake.webp'));
    const uploaded = await send(photo, 'torta.webp', 'image/webp');
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBeLessThan(300);
    expect((await fetch(`${strapi.url}${uploaded.body[0].url}`)).status).toBe(200);
    expect((await send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg', 'image/svg+xml')).status).toBeGreaterThanOrEqual(400);
    // The content counts, not the name
    expect((await send(Buffer.from('%PDF-1.7\n'), 'x.png', 'image/png')).status).toBeGreaterThanOrEqual(400);
    expect((await send(Buffer.alloc(6 * 1024 * 1024), 'x.png', 'image/png')).status).toBeGreaterThanOrEqual(400);
  });
});
