import type { AddressInfo } from 'node:net';
import type { FastifyBaseLogger } from 'fastify';
import { GrpcServer } from './adapters/grpc/server.js';
import { createHttpServer } from './adapters/http/server.js';
import { Metrics } from './adapters/metrics.js';
import { RedisCache } from './adapters/redis/redis-cache.js';
import { StrapiSource } from './adapters/strapi/strapi-source.js';
import { CatalogReader } from './app/catalog-reader.js';
import type { Config } from './config.js';

export interface Service {
  httpPort: number;
  grpcPort: number;
  /** Ends what is in progress, and then closes Redis. */
  stop(timeoutMs: number): Promise<void>;
}

/** Joins the adapters and the use cases. It waits for neither Redis nor Strapi. */
export async function startService(config: Config, log: FastifyBaseLogger): Promise<Service> {
  const metrics = new Metrics(log);
  const cache = new RedisCache(config.redis);
  cache.connect();
  const reader = new CatalogReader(new StrapiSource(config.strapiUrl, config.readToken), cache, metrics);
  const http = createHttpServer({ reader, metrics, log, noticeKey: config.noticeKey });
  const grpc = new GrpcServer({ reader, metrics, log });

  const grpcPort = await grpc.listen(`0.0.0.0:${config.grpcPort}`);
  await http.listen({ host: '0.0.0.0', port: config.httpPort });
  const { port: httpPort } = http.server.address() as AddressInfo;
  log.info({ httpPort, grpcPort }, 'catalog-service started');

  return {
    httpPort,
    grpcPort,
    stop: async (timeoutMs) => {
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref());
      await Promise.all([Promise.race([http.close(), timeout]), grpc.close(timeoutMs)]);
      reader.close();
      cache.close();
    },
  };
}
