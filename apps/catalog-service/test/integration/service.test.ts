import { createHmac } from 'node:crypto';
import { credentials, type ServiceError, status } from '@grpc/grpc-js';
import { createClient } from '@redis/client';
import { pino } from 'pino';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  CatalogServiceClient,
  type GetStoreProductsResponse,
} from '../../src/adapters/grpc/generated/barriomarket/catalog/v1/catalog.js';
import { COPY_TTL_S, INDEX_KEY, RedisCache, storeKey, VERSION_KEY, VERSION_TTL_S } from '../../src/adapters/redis/redis-cache.js';
import { type Service, startService } from '../../src/service.js';
import { documents, ESPIGA, VECINO } from '../support/documents.js';
import { FakeStrapi } from '../support/fake-strapi.js';
import { TcpProxy } from '../support/tcp-proxy.js';

const TOKEN = 'read-token-of-the-integration-tests';
const KEY = 'notice-key-of-the-integration-tests';

describe('catalog-service with Redis', () => {
  let container: StartedTestContainer;
  let redis: ReturnType<typeof createClient>;
  let proxy: TcpProxy;
  let strapi: FakeStrapi;
  let strapiUrl: string;
  let service: Service;
  let grpc: CatalogServiceClient;
  let logs: string;

  const log = () => pino({ level: 'info' }, { write: (line: string) => void (logs += line) });
  const config = () => ({
    httpPort: 0,
    grpcPort: 0,
    logLevel: 'info',
    redis: { host: '127.0.0.1', port: 0 },
    strapiUrl,
    readToken: TOKEN,
    noticeKey: KEY,
  });

  beforeAll(async () => {
    container = await new GenericContainer('redis:7.4-alpine').withExposedPorts(6379).start();
    redis = createClient({ socket: { host: container.getHost(), port: container.getMappedPort(6379) } });
    await redis.connect();
  });
  afterAll(async () => {
    await redis?.close();
    await container?.stop();
  });
  beforeEach(async () => {
    await redis.flushAll();
    logs = '';
    strapi = new FakeStrapi(documents(), TOKEN);
    strapiUrl = await strapi.start();
    proxy = new TcpProxy(container.getHost(), container.getMappedPort(6379));
    const port = await proxy.start();
    service = await startService({ ...config(), redis: { host: '127.0.0.1', port } }, log());
    grpc = new CatalogServiceClient(`127.0.0.1:${service.grpcPort}`, credentials.createInsecure());
    // Its connection to Redis
    await vi.waitFor(async () => {
      expect((await notify()).status).toBe(204);
    });
  });
  afterEach(async () => {
    grpc?.close();
    await service?.stop(1000);
    await strapi?.stop();
    await proxy?.stop();
  });

  /** Its answers wait until the returned function is called. */
  const holdStrapi = () => {
    let open: (() => void) | undefined;
    strapi.gate = new Promise((resolve) => (open = resolve));
    return () => open?.();
  };
  const get = (path: string) => fetch(`http://127.0.0.1:${service.httpPort}${path}`);
  const price = async () => {
    const response = await get('/api/v1/products/SKU-PAN');
    return response.ok ? ((await response.json()) as { price: string }).price : response.status;
  };
  /** Strapi answers once the 50 wait for it: a request that is late finds the read of the others already over. */
  const fiftyAtOnce = async () => {
    const open = holdStrapi();
    // The last thing that a request asks Redis before it reads Strapi, or joins who is reading it
    const version = vi.spyOn(RedisCache.prototype, 'openVersion');
    const answers = Array.from({ length: 50 }, price);
    try {
      await vi.waitFor(() => expect(version.mock.settledResults.filter(({ type }) => type !== 'incomplete')).toHaveLength(50));
    } finally {
      version.mockRestore();
      open();
    }
    return Promise.all(answers);
  };
  const notify = (key = KEY, seconds = 0) => {
    const body = '{"changes":1}';
    const timestamp = String(Math.floor(Date.now() / 1000) + seconds);
    const signature = `sha256=${createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex')}`;
    return fetch(`http://127.0.0.1:${service.httpPort}/internal/catalog/changes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Catalog-Timestamp': timestamp, 'X-Catalog-Signature': signature },
      body,
    });
  };
  const call = (tenantId: string, skus: string[]) =>
    new Promise<GetStoreProductsResponse>((resolve, reject) => {
      grpc.getStoreProducts({ tenantId, skus }, (error, response) => (error ? reject(error) : resolve(response)));
    });
  const codeOf = (tenantId: string, skus: string[]) => call(tenantId, skus).then(() => status.OK, (error: ServiceError) => error.code);
  const timed = async <Value>(work: () => Promise<Value>): Promise<[Value, number]> => {
    const start = performance.now();
    return [await work(), performance.now() - start];
  };

  test('saves one entry per store and the list, with their expiries, and never if a store is open', async () => {
    expect(await price()).toBe('1.00');
    expect((await redis.keys('*')).sort()).toEqual([VERSION_KEY, INDEX_KEY, storeKey(ESPIGA), storeKey(VECINO)].sort());
    const [version, index, store] = await Promise.all([VERSION_KEY, INDEX_KEY, storeKey(ESPIGA)].map((key) => redis.ttl(key)));
    expect(version).toBeGreaterThan(VERSION_TTL_S - 10);
    expect(version).toBeLessThanOrEqual(VERSION_TTL_S);
    for (const ttl of [index, store]) expect(ttl).toBeGreaterThan(COPY_TTL_S - 10);
    for (const key of [INDEX_KEY, storeKey(ESPIGA)]) expect(await redis.get(key)).not.toMatch(/"open"/);
    expect(await price()).toBe('1.00');
    expect(strapi.reads).toBe(1);
  });

  test('a notice makes the next request read the change, also a store that is no longer there', async () => {
    expect(await price()).toBe('1.00');
    strapi.documents = documents('2.00');
    strapi.documents.stores.pop();
    expect(await price()).toBe('1.00');
    expect((await notify()).status).toBe(204);
    expect(await price()).toBe('2.00');
    expect((await get('/api/v1/stores/el-vecino')).status).toBe(404);
    expect((await get('/api/v1/products/SKU-ARROZ')).status).toBe(404);
    expect(await codeOf(VECINO, ['SKU-ARROZ'])).toBe(status.NOT_FOUND);
  });

  test('a notice with another key, or old, changes nothing', async () => {
    await price();
    const version = await redis.get(VERSION_KEY);
    expect((await notify('another-key-that-is-not-the-one-we-share')).status).toBe(401);
    expect((await notify(KEY, -301)).status).toBe(401);
    expect((await notify(KEY, 302)).status).toBe(401);
    const unsigned = await fetch(`http://127.0.0.1:${service.httpPort}/internal/catalog/changes`, { method: 'POST' });
    expect(unsigned.status).toBe(401);
    expect(await redis.get(VERSION_KEY)).toBe(version);
    expect(logs).not.toContain(KEY);
  });

  test('a read that started before the notice does not save the old data', async () => {
    const open = holdStrapi();
    const before = price();
    await vi.waitFor(() => expect(strapi.reads).toBe(1));
    // Published while the first read is in progress
    strapi.documents = documents('2.00');
    expect((await notify()).status).toBe(204);
    const after = price();
    await vi.waitFor(() => expect(strapi.reads).toBe(2));
    open();
    expect(await before).toBe('1.00');
    expect(await after).toBe('2.00');
    expect(await price()).toBe('2.00');
    expect(await redis.get(storeKey(ESPIGA))).toContain('"price":"2.00"');
    expect(strapi.reads).toBe(2);
  });

  test('the same when Redis removed the version to make room', async () => {
    const open = holdStrapi();
    const before = price();
    await vi.waitFor(() => expect(strapi.reads).toBe(1));
    await redis.del(VERSION_KEY);
    open();
    expect(await before).toBe('1.00');
    expect(await redis.exists(INDEX_KEY)).toBe(0);
  });

  test('without a notice, the change shows when the version expires', async () => {
    await price();
    strapi.documents = documents('2.00');
    await redis.pExpire(VERSION_KEY, 1);
    await vi.waitFor(async () => expect(await price()).toBe('2.00'));
  });

  test('50 requests at once make one read, and two without Redis', async () => {
    expect(new Set(await fiftyAtOnce())).toEqual(new Set(['1.00']));
    expect(strapi.reads).toBe(1);
    proxy.cut();
    await vi.waitFor(async () => expect((await notify()).status).toBe(503));
    strapi.reads = 0;
    strapi.documents = documents('2.00');
    expect(new Set(await fiftyAtOnce())).toEqual(new Set(['2.00']));
    expect(strapi.reads).toBe(2);
    const metrics = await (await get('/metrics')).text();
    expect(metrics).toContain('catalog_dependency_up{dependency="redis"} 0');
    expect(metrics).toMatch(/catalog_cache_reads_total{result="direct"} \d+/);
    // And with Redis back, the cache works again
    proxy.mode = 'ok';
    await vi.waitFor(async () => expect((await notify()).status).toBe(204), { timeout: 5000 });
    expect(await price()).toBe('2.00');
    expect(logs).toContain('redis works again');
  });

  test('a Redis that does not answer does not stop the requests', async () => {
    expect(await price()).toBe('1.00');
    proxy.mode = 'hang';
    strapi.documents = documents('2.00');
    const [first, slowest] = await timed(price);
    expect(first).toBe('2.00');
    expect(slowest).toBeLessThan(1500);
    const [second, fast] = await timed(price);
    expect(second).toBe('2.00');
    expect(fast).toBeLessThan(200);
  });

  test('a Strapi that accepts the connection and does not answer: only the first request waits', async () => {
    expect(await price()).toBe('1.00');
    strapi.mode = 'hang';
    strapi.documents = documents('2.00');
    expect((await notify()).status).toBe(204);
    const [first, wait] = await timed(price);
    expect(first).toBe('1.00');
    expect(wait).toBeGreaterThan(1500);

    // For longer than an attempt and its pause, so some of these fall during one
    const waits: number[] = [];
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      const [answer, rest] = await timed(price);
      expect(answer).toBe('1.00');
      const [response, grpcTime] = await timed(() => call(ESPIGA, ['SKU-PAN']));
      expect(response.products[0].price).toBe('1.00');
      const [stores, listTime] = await timed(() => get('/api/v1/stores'));
      expect(stores.status).toBe(200);
      waits.push(rest, grpcTime, listTime);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(waits.length).toBeGreaterThan(100);
    expect(Math.max(...waits)).toBeLessThan(500);
    expect(strapi.reads).toBeGreaterThan(2);
    const metrics = await (await get('/metrics')).text();
    expect(metrics).toContain('catalog_dependency_up{dependency="strapi"} 0');
    expect(metrics).toMatch(/catalog_cache_reads_total{result="stale"} \d+/);
    // Once, and not in every request
    expect(logs.match(/strapi fails/g)).toHaveLength(1);
    expect(logs).not.toContain(TOKEN);

    strapi.recover();
    await vi.waitFor(async () => expect(await price()).toBe('2.00'), { timeout: 5000 });
    expect(logs).toContain('strapi works again');
    // Back to normal: a notice shows in the next request
    strapi.documents = documents('3.00');
    await notify();
    expect(await price()).toBe('3.00');
  });

  test('a Strapi that fails: the last copy, and 503 when there is none', async () => {
    strapi.mode = 'error';
    expect(await price()).toBe(503);
    expect((await get('/api/v1/stores')).headers.get('retry-after')).toBe('1');
    expect(await codeOf(ESPIGA, ['SKU-PAN'])).toBe(status.UNAVAILABLE);
    expect((await get('/health/ready')).status).toBe(200);

    strapi.recover();
    await vi.waitFor(async () => expect(await price()).toBe('1.00'), { timeout: 5000 });
    strapi.mode = 'error';
    await notify();
    expect(await price()).toBe('1.00');
    expect((await get('/api/v1/products/none')).status).toBe(404);
    // The list says that the store exists, so its absence is not a 404
    await redis.del(storeKey(ESPIGA));
    expect(await price()).toBe(503);
    expect(await codeOf(ESPIGA, ['SKU-PAN'])).toBe(status.UNAVAILABLE);
  });

  test('reads every page', async () => {
    const [bread] = strapi.documents.products;
    for (let i = 0; i < 250; i += 1) strapi.documents.products.push({ ...bread, sku: `SKU-${i}`, name: `Pan ${i}` });
    const menu = (await (await get('/api/v1/stores/la-espiga/menu')).json()) as { categories: { products: unknown[] }[] };
    expect(menu.categories[0].products).toHaveLength(252);
  });

  test('a photo comes from Strapi, and no other file does', async () => {
    const photo = await get('/api/v1/catalog/photos/sku-pan.webp');
    expect([photo.status, photo.headers.get('content-type'), await photo.text()]).toEqual([200, 'image/webp', 'photo']);
    strapi.photos = 0;
    for (const file of ['other.webp', '..%2fsku-pan.webp', '%2e%2e%2f%2e%2e%2fadmin', '.gitkeep']) {
      expect((await get(`/api/v1/catalog/photos/${file}`)).status, file).toBe(404);
    }
    expect(strapi.photos).toBe(0);
    // The list is in the cache, but the photos are not
    strapi.mode = 'hang';
    const missing = await get('/api/v1/catalog/photos/sku-pan.webp');
    expect(missing.status).toBe(503);
  });

  test('gRPC: the store, the products in order, and the SKUs of others', async () => {
    const response = await call(ESPIGA, ['SKU-TORTA', 'SKU-ARROZ', 'SKU-AGOTADO', 'SKU-TORTA']);
    expect(response).toEqual({
      store: {
        tenantId: ESPIGA,
        slug: 'la-espiga',
        name: 'Panadería La Espiga',
        location: { latitude: -0.18, longitude: -78.47 },
        deliveryFee: '0.90',
        open: true,
        opensAt: undefined,
      },
      products: [
        { sku: 'SKU-TORTA', name: 'Torta', price: '12.50', available: true },
        { sku: 'SKU-AGOTADO', name: 'Allulla', price: '1.00', available: false },
      ],
      unknownSkus: ['SKU-ARROZ'],
    });
    const hundred = Array.from({ length: 100 }, (_, i) => `S${i}`);
    expect((await call(ESPIGA, hundred)).unknownSkus).toHaveLength(100);
    for (const [tenantId, skus] of [
      ['demo', ['SKU-PAN']],
      [ESPIGA.toUpperCase(), ['SKU-PAN']],
      [ESPIGA, []],
      [ESPIGA, [...hundred, 'S100']],
      [ESPIGA, ['']],
      [ESPIGA, ['x'.repeat(65)]],
    ] as const) {
      expect(await codeOf(tenantId, [...skus]), `${tenantId} ${skus.length}`).toBe(status.INVALID_ARGUMENT);
    }
    expect(await codeOf('11111111-2222-4333-8444-555555555555', ['SKU-PAN'])).toBe(status.NOT_FOUND);
  });

  test('two replicas: the notice of one is for both', async () => {
    const other = await startService({ ...config(), redis: { host: container.getHost(), port: container.getMappedPort(6379) } }, log());
    const otherPrice = async () =>
      ((await (await fetch(`http://127.0.0.1:${other.httpPort}/api/v1/products/SKU-PAN`)).json()) as { price: string }).price;
    try {
      expect([await price(), await otherPrice()]).toEqual(['1.00', '1.00']);
      strapi.documents = documents('2.00');
      await notify();
      expect([await otherPrice(), await price()]).toEqual(['2.00', '2.00']);
    } finally {
      await other.stop(1000);
    }
  });

  test('stops after answering what is in progress', async () => {
    const open = holdStrapi();
    const [http, rpc] = [price(), call(VECINO, ['SKU-ARROZ'])];
    await vi.waitFor(() => expect(strapi.reads).toBe(1));
    const stopped = service.stop(5000);
    setTimeout(open, 200);
    expect(await http).toBe('1.00');
    expect((await rpc).products).toHaveLength(1);
    await stopped;
    await expect(price()).rejects.toThrow();
  });
});
