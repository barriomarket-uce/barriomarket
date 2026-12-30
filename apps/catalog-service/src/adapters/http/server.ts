import { Readable } from 'node:stream';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance, type FastifyReply, LogController } from 'fastify';
import { type CatalogReader, CatalogUnavailableError } from '../../app/catalog-reader.js';
import { findProduct } from '../../domain/catalog.js';
import type { Metrics } from '../metrics.js';
import { isSigned } from './signature.js';
import { menu, PHOTOS_PATH, productDetail, storeDetail, storeSummary } from './views.js';

export interface HttpOptions {
  reader: CatalogReader;
  metrics: Metrics;
  log: FastifyBaseLogger;
  noticeKey: string;
  now?: () => Date;
}

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
};
/** The address of a photo changes with it (views.ts). */
const PHOTO_CACHE = 'public, max-age=31536000, immutable';
/** Kong keeps an idle connection for 60 s. A shorter time here could close one that it is about to use. */
const KEEP_ALIVE_MS = 75_000;

export function createHttpServer({ reader, metrics, log, noticeKey, now = () => new Date() }: HttpOptions): FastifyInstance {
  const app = Fastify({
    loggerInstance: log,
    // The metrics count the requests. The log only has what somebody has to look at
    logController: new LogController({ disableRequestLogging: true }),
    keepAliveTimeout: KEEP_ALIVE_MS,
    forceCloseConnections: 'idle',
    // What arrives while it closes is still answered
    return503OnClosing: false,
    exposeHeadRoutes: false,
    bodyLimit: 1024,
    // A SKU has up to 64 characters, and each one can take 12 in the address
    routerOptions: { maxParamLength: 1024 },
    // An address that cannot be decoded names nothing
    frameworkErrors: (_error, _request, reply) => void problem(reply, 404, 'Not found'),
  });

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unknown';
    if (route.startsWith('/health') || route === '/metrics') return;
    metrics.http.observe({ method: request.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
  });
  app.setNotFoundHandler((_request, reply) => problem(reply, 404, 'Not found'));
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof CatalogUnavailableError) {
      return problem(reply.header('Retry-After', '1'), 503, 'The catalog is not available', 'Try again in a moment.');
    }
    if (error.statusCode && error.statusCode < 500) return problem(reply, error.statusCode, 'Invalid request');
    request.log.error({ err: error, route: request.routeOptions.url }, 'unexpected error');
    return problem(reply, 500, 'Internal error');
  });

  app.get('/health/live', async () => ({ status: 'UP' }));
  // Neither Strapi nor Redis: the service answers without any of them
  app.get('/health/ready', async () => ({ status: 'UP' }));
  app.get('/metrics', async (_request, reply) => {
    return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });

  void app.register(async (api) => {
    api.addHook('onRequest', async (_request, reply) => void reply.header('Cache-Control', 'no-store'));

    api.get('/api/v1/stores', async () => {
      const { stores } = await reader.index();
      const instant = now();
      return { items: stores.map((store) => storeSummary(store, instant)) };
    });

    const storeWith = (slug: string) => reader.store(({ stores }) => stores.find((store) => store.slug === slug)?.tenantId);
    api.get<{ Params: { slug: string } }>('/api/v1/stores/:slug', async ({ params }, reply) => {
      const found = await storeWith(params.slug);
      return found ? storeDetail(found.store, now()) : problem(reply, 404, 'Store not found');
    });
    api.get<{ Params: { slug: string } }>('/api/v1/stores/:slug/menu', async ({ params }, reply) => {
      const found = await storeWith(params.slug);
      return found ? menu(found, now()) : problem(reply, 404, 'Store not found');
    });

    api.get<{ Params: { sku: string } }>('/api/v1/products/:sku', async ({ params: { sku } }, reply) => {
      const catalog = await reader.store(({ tenantBySku }) => (Object.hasOwn(tenantBySku, sku) ? tenantBySku[sku] : undefined));
      const found = catalog && findProduct(catalog, sku);
      if (!found) return problem(reply, 404, 'Product not found');
      return productDetail(catalog.store, found.category, found.product, now());
    });

    api.get<{ Params: { file: string } }>(`${PHOTOS_PATH}/:file`, async ({ params: { file } }, reply) => {
      const photo = await reader.photo(file);
      if (!photo) return problem(reply, 404, 'Photo not found');
      reply.header('Cache-Control', PHOTO_CACHE).type(CONTENT_TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()]);
      if (photo.length) reply.header('Content-Length', photo.length);
      return reply.send(Readable.fromWeb(photo.body as Parameters<typeof Readable.fromWeb>[0]));
    });
  });

  // The notices of Strapi. No route of Kong covers this path
  void app.register(async (internal) => {
    // The signature is of the body as it arrived
    internal.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => done(null, body));
    internal.post<{ Body: string }>('/internal/catalog/changes', async (request, reply) => {
      const { 'x-catalog-timestamp': timestamp, 'x-catalog-signature': signature } = request.headers;
      if (!isSigned(noticeKey, request.body ?? '', timestamp, signature, now())) {
        metrics.notices.inc({ result: 'rejected' });
        request.log.warn('change notice rejected: wrong signature or time');
        return problem(reply, 401, 'Wrong signature or time');
      }
      const changes = changesIn(request.body);
      if (changes === undefined) return problem(reply, 400, 'Invalid request');
      try {
        await reader.invalidate();
      } catch {
        metrics.notices.inc({ result: 'failed' });
        return problem(reply.header('Retry-After', '1'), 503, 'The cache could not be invalidated');
      }
      metrics.notices.inc({ result: 'applied' });
      request.log.info({ changes }, 'the catalog changed');
      return reply.code(204).send();
    });
  });

  return app;
}

function changesIn(body: string): number | undefined {
  try {
    const { changes } = JSON.parse(body) as { changes?: unknown };
    return Number.isSafeInteger(changes) && (changes as number) > 0 ? (changes as number) : undefined;
  } catch {
    return undefined;
  }
}

/** RFC 9457 */
function problem(reply: FastifyReply, status: number, title: string, detail = title): FastifyReply {
  return reply
    .code(status)
    .header('Cache-Control', 'no-store')
    .type('application/problem+json')
    .send(JSON.stringify({ type: 'about:blank', title, status, detail }));
}
