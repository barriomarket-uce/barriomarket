import { readdirSync } from 'node:fs';
import type { StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SEED_STORES } from '../../src/seed/plan';
import { DEMO_TENANT_ID, Panel, publicFolder, query, startDatabase, StrapiProcess } from './environment';

const EXPECTED = { stores: 3, categories: 13, products: 32 };

const count = async (database: StartedTestContainer) =>
  (
    await query<Record<string, number>>(
      database,
      `SELECT (SELECT count(*)::int FROM catalog.stores WHERE published_at IS NOT NULL) AS stores,
              (SELECT count(*)::int FROM catalog.categories) AS categories,
              (SELECT count(*)::int FROM catalog.products WHERE published_at IS NOT NULL) AS products`,
    )
  )[0];

describe('initial load', () => {
  let database: StartedTestContainer;
  let folder: ReturnType<typeof publicFolder>;
  let strapi: StrapiProcess | undefined;
  let tablesBefore: string[];

  const otherTables = async () =>
    (
      await query<{ name: string }>(
        database,
        `SELECT schemaname || '.' || tablename AS name FROM pg_tables
         WHERE schemaname NOT IN ('catalog', 'pg_catalog', 'information_schema') ORDER BY 1`,
      )
    ).map(({ name }) => name);
  const restart = async (env?: Record<string, string>) => {
    await strapi?.kill();
    strapi = await StrapiProcess.start({ database, publicDir: folder.path, env });
    return strapi;
  };

  beforeAll(async () => {
    database = await startDatabase();
    folder = publicFolder();
    tablesBefore = await otherTables();
  });

  afterAll(async () => {
    await strapi?.kill();
    folder?.remove();
    await database?.stop();
  });

  test('does not start without a valid DEMO_TENANT_ID', async () => {
    for (const DEMO_TENANT_ID of [undefined, 'demo']) {
      const failed = await StrapiProcess.spawn({ database, publicDir: folder.path, env: { DEMO_TENANT_ID } });
      expect(await failed.waitForExit()).not.toBe(0);
      expect(failed.log).toContain('DEMO_TENANT_ID is missing or is not a UUID');
    }
  });

  test('a load cut halfway leaves nothing, and the next start completes it', async () => {
    const cut = await StrapiProcess.spawn({ database, publicDir: folder.path });
    await cut.waitForLog('la-espiga ready to commit');
    await cut.kill();
    expect(cut.log).not.toContain('stores loaded');
    expect(await count(database)).toEqual({ stores: 0, categories: 0, products: 0 });

    const { log } = await restart();
    expect(log).toContain('3 stores loaded');
    expect(await count(database)).toEqual(EXPECTED);
  });

  test('the content is the one of the seed, published and with its photos', async () => {
    const rows = await query<Record<string, unknown>>(
      database,
      `SELECT s.slug, s.tenant_id, c.name AS category, p.sku, p.name, p.description, p.price::float AS price, p.available, f.url
       FROM catalog.products p
       JOIN catalog.products_category_lnk pc ON pc.product_id = p.id
       JOIN catalog.categories c ON c.id = pc.category_id
       JOIN catalog.categories_store_lnk cs ON cs.category_id = c.id
       JOIN catalog.stores s ON s.id = cs.store_id AND s.published_at IS NOT NULL
       JOIN catalog.files_related_mph m ON m.related_id = p.id AND m.related_type = 'api::product.product' AND m.field = 'photo'
       JOIN catalog.files f ON f.id = m.file_id
       WHERE p.published_at IS NOT NULL ORDER BY p.sku`,
    );
    const expected = SEED_STORES.flatMap(({ slug, tenantId, categories }) =>
      categories.flatMap(({ name: category, products }) =>
        products.map(({ sku, name, description, price }) => ({
          slug,
          tenant_id: tenantId ?? DEMO_TENANT_ID,
          category,
          sku,
          name,
          description,
          price,
          available: true,
          url: expect.stringMatching(/^\/uploads\/.+\.webp$/),
        })),
      ),
    ).sort((a, b) => (a.sku < b.sku ? -1 : 1));
    expect(rows).toEqual(expected);

    for (const url of new Set(rows.map((row) => row.url))) {
      const photo = await fetch(`${strapi?.url}${url}`);
      expect(photo.status).toBe(200);
      expect(photo.headers.get('content-type')).toBe('image/webp');
    }
  });

  test('Strapi creates no table outside its schema', async () => {
    expect(await otherTables()).toEqual(tablesBefore);
  });

  test('a restart keeps an edit and a deletion, and repeats nothing', async () => {
    const panel = await Panel.signIn(strapi as StrapiProcess);
    const bread = await panel.find('product', 'sku', 'SKU-PAN-AGUA');
    const coffee = await panel.find('product', 'sku', 'SKU-CAFE');
    expect((await panel.publish('product', bread.documentId, { price: 0.25 })).status).toBe(200);
    expect((await panel.delete('product', coffee.documentId)).status).toBe(200);
    const files = readdirSync(`${folder.path}/uploads`);

    const { log } = await restart();
    expect(log).not.toContain('Catalog seed');
    expect(log).not.toContain('Administrator created');
    expect(await count(database)).toEqual({ ...EXPECTED, products: 31 });
    expect(readdirSync(`${folder.path}/uploads`)).toEqual(files);
    const [row] = await query<{ price: number }>(
      database,
      `SELECT price::float AS price FROM catalog.products WHERE sku = 'SKU-PAN-AGUA' AND published_at IS NOT NULL`,
    );
    expect(row.price).toBe(0.25);
  });

  test('another DEMO_TENANT_ID after the load is a warning, and changes nothing', async () => {
    const { log } = await restart({ DEMO_TENANT_ID: '11111111-2222-4333-8444-555555555555' });
    expect(log).toContain('The tenantId of la-espiga is not DEMO_TENANT_ID');
    const rows = await query<{ tenant_id: string }>(database, `SELECT DISTINCT tenant_id FROM catalog.stores WHERE slug = 'la-espiga'`);
    expect(rows).toEqual([{ tenant_id: DEMO_TENANT_ID }]);
  });
});
