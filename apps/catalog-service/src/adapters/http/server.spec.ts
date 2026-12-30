import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { documents, ESPIGA } from '../../../test/support/documents.js';
import { MemoryCache } from '../../../test/support/memory-cache.js';
import { CatalogReader } from '../../app/catalog-reader.js';
import type { PublishedDocuments } from '../../domain/catalog.js';
import { Metrics } from '../metrics.js';
import { createHttpServer } from './server.js';

const spec = parse(readFileSync(new URL('../../../openapi.yaml', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats.default(ajv);
ajv.addSchema(spec, 'openapi');

/** The answer is the one that openapi.yaml promises for its status. */
function expectContract(path: string, response: { statusCode: number; body: string; headers: Record<string, unknown> }) {
  let declared = spec.paths[path].get.responses[response.statusCode];
  expect(declared, `${path} ${response.statusCode}`).toBeDefined();
  let pointer = `#/paths/${path.replaceAll('~', '~0').replaceAll('/', '~1')}/get/responses/${response.statusCode}`;
  if (declared.$ref) {
    pointer = declared.$ref;
    declared = spec.components.responses[declared.$ref.split('/').at(-1)];
  }
  const type = String(response.headers['content-type']).split(';')[0];
  expect(Object.keys(declared.content)).toContain(type);
  const valid = ajv.validate({ $ref: `openapi${pointer}/content/${type.replaceAll('/', '~1')}/schema` }, JSON.parse(response.body));
  expect(valid, ajv.errorsText()).toBe(true);
}

describe('http', () => {
  // A Monday at 10:00 in Quito
  const NOW = new Date('2026-12-28T15:00:00Z');
  let source: { documents: PublishedDocuments | Error };
  let app: FastifyInstance;
  let reader: CatalogReader;
  let metrics: Metrics;

  beforeEach(() => {
    source = { documents: documents() };
    const log = pino({ level: 'silent' });
    metrics = new Metrics(log);
    reader = new CatalogReader(
      {
        load: async () => {
          if (source.documents instanceof Error) throw source.documents;
          return source.documents;
        },
        photo: async (file) => {
          if (source.documents instanceof Error) throw source.documents;
          return file === 'sku-pan.webp' ? { body: new Blob(['photo']).stream(), length: 5 } : null;
        },
      },
      new MemoryCache(),
      metrics,
    );
    app = createHttpServer({ reader, metrics, log, noticeKey: 'k'.repeat(32), now: () => NOW });
  });
  afterEach(async () => {
    reader.close();
    await app.close();
  });
  const get = (url: string) => app.inject({ method: 'GET', url });

  test('the stores, with the price as text and without the schedule', async () => {
    const response = await get('/api/v1/stores');
    expectContract('/api/v1/stores', response);
    expect(response.headers['cache-control']).toBe('no-store');
    const { items } = response.json();
    expect(items).toHaveLength(2);
    expect(items[1]).toEqual({
      slug: 'la-espiga',
      tenantId: ESPIGA,
      name: 'Panadería La Espiga',
      description: null,
      neighbourhood: 'Quito',
      location: { lat: -0.18, lon: -78.47 },
      deliveryFee: '0.90',
      open: true,
      opensAt: null,
    });
    expect(items[0]).toMatchObject({ slug: 'el-vecino', open: false, opensAt: null });
  });

  test('a closed store says when it opens, and Monday is the first day', async () => {
    const { stores } = source.documents as PublishedDocuments;
    stores[0].schedule = { ...stores[1].schedule, tuesday: [{ opensAt: '07:30', closesAt: '12:00' }] };
    const response = await get('/api/v1/stores/la-espiga');
    expectContract('/api/v1/stores/{slug}', response);
    expect(response.json()).toMatchObject({ open: false, opensAt: '2026-12-29T07:30:00-05:00', schedule: { monday: [], tuesday: stores[0].schedule.tuesday } });
    expect(Object.keys(response.json().schedule)[0]).toBe('monday');
  });

  test('the menu', async () => {
    const response = await get('/api/v1/stores/la-espiga/menu');
    expectContract('/api/v1/stores/{slug}/menu', response);
    const { store, categories } = response.json();
    expect(store.tenantId).toBe(ESPIGA);
    expect(categories.map(({ name }: { name: string }) => name)).toEqual(['Panes', 'Tortas']);
    expect(categories[0].products[0]).toMatchObject({ sku: 'SKU-AGOTADO', available: false });
    expect(categories[1].products[0]).toMatchObject({ price: '12.50', photoUrl: '/api/v1/catalog/photos/sku-torta.webp?v=v1' });
  });

  test('a product, also with a SKU that needs encoding', async () => {
    const { products } = source.documents as PublishedDocuments;
    const strange = `ñ/%? ${'€'.repeat(59)}`;
    products.push({ ...products[0], sku: strange, photo: null });
    const response = await get(`/api/v1/products/${encodeURIComponent(strange)}`);
    expectContract('/api/v1/products/{sku}', response);
    expect(response.json()).toMatchObject({ sku: strange, photoUrl: null, category: { id: 'breads', name: 'Panes' }, store: { slug: 'la-espiga' } });
  });

  test('what does not exist is a 404, without the names of Object', async () => {
    for (const [path, url] of [
      ['/api/v1/stores/{slug}', '/api/v1/stores/none'],
      ['/api/v1/stores/{slug}/menu', '/api/v1/stores/none/menu'],
      ['/api/v1/products/{sku}', '/api/v1/products/none'],
      ['/api/v1/products/{sku}', '/api/v1/products/constructor'],
      ['/api/v1/products/{sku}', '/api/v1/products/__proto__'],
      ['/api/v1/products/{sku}', '/api/v1/products/%E0%A4%A'],
      ['/api/v1/products/{sku}', `/api/v1/products/${'x'.repeat(2000)}`],
      ['/api/v1/catalog/photos/{file}', '/api/v1/catalog/photos/none.webp'],
    ]) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(404);
      expectContract(path, response);
    }
  });

  test('a photo is for a year, and only one of the catalog', async () => {
    const response = await get('/api/v1/catalog/photos/sku-pan.webp?v=anything');
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('photo');
    expect(response.headers).toMatchObject({
      'content-type': 'image/webp',
      'content-length': '5',
      'cache-control': 'public, max-age=31536000, immutable',
    });
    for (const file of ['..%2f..%2fetc%2fpasswd', '%2e%2e%2f.env', '..%5cx.webp', 'SKU-PAN.webp', 'other.webp']) {
      const refused = await get(`/api/v1/catalog/photos/${file}`);
      expect(refused.statusCode, file).toBe(404);
      expect(refused.headers['cache-control']).toBe('no-store');
    }
  });

  test('without Strapi and without a copy, 503; the service is still ready', async () => {
    source.documents = new Error('strapi');
    for (const [path, url] of [
      ['/api/v1/stores', '/api/v1/stores'],
      ['/api/v1/stores/{slug}', '/api/v1/stores/la-espiga'],
      ['/api/v1/products/{sku}', '/api/v1/products/SKU-PAN'],
      ['/api/v1/catalog/photos/{file}', '/api/v1/catalog/photos/sku-pan.webp'],
    ]) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(503);
      expect(response.headers['retry-after']).toBe('1');
      expectContract(path, response);
    }
    for (const url of ['/health/ready', '/health/live']) expect((await get(url)).statusCode).toBe(200);
  });

  test('the metrics use the template of the route', async () => {
    await get('/api/v1/products/SKU-PAN');
    await get('/api/v1/unknown/123');
    const text = (await get('/metrics')).body;
    expect(text).toContain('http_server_requests_seconds_count{method="GET",route="/api/v1/products/:sku",status="200"} 1');
    expect(text).toContain('route="unknown",status="404"');
    expect(text).toContain('catalog_cache_reads_total{result="miss"} 1');
    expect(text).toContain('catalog_dependency_up{dependency="strapi"} 1');
    expect(text).not.toContain('SKU-PAN');
  });

  test('every path of the contract has its route', async () => {
    await app.ready();
    for (const path of Object.keys(spec.paths)) expect(app.hasRoute({ method: 'GET', url: path.replace(/{(\w+)}/g, ':$1') }), path).toBe(true);
  });
});
