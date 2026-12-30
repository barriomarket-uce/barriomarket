import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { CatalogMonitor, Dependency, ReadResult } from '../ports/catalog-monitor.js';

export interface Log {
  info(fields: object, message: string): void;
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

const BUCKETS = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];

/** Metrics of the service. A dependency goes to the log only when its state changes, not in every request. */
export class Metrics implements CatalogMonitor {
  readonly registry = new Registry();
  readonly http = new Histogram({
    name: 'http_server_requests_seconds',
    help: 'Duration of the HTTP requests, by the template of their route.',
    labelNames: ['method', 'route', 'status'],
    buckets: BUCKETS,
    registers: [this.registry],
  });
  readonly grpc = new Histogram({
    name: 'grpc_server_requests_seconds',
    help: 'Duration of the gRPC calls.',
    labelNames: ['method', 'code'],
    buckets: BUCKETS,
    registers: [this.registry],
  });
  readonly notices = new Counter({
    name: 'catalog_change_notices_total',
    help: 'Change notices of Strapi, by result: applied, rejected or failed.',
    labelNames: ['result'],
    registers: [this.registry],
  });
  private readonly reads = new Counter({
    name: 'catalog_cache_reads_total',
    help: 'Reads of the catalog, by where the answer came from: hit, miss, direct (without Redis), stale or unavailable.',
    labelNames: ['result'],
    registers: [this.registry],
  });
  private readonly up = new Gauge({
    name: 'catalog_dependency_up',
    help: '1 when the last use of the dependency worked, 0 when it failed.',
    labelNames: ['dependency'],
    registers: [this.registry],
  });
  private readonly state = new Map<Dependency, boolean>();

  constructor(private readonly log: Log) {
    collectDefaultMetrics({ register: this.registry });
  }

  read(result: ReadResult): void {
    this.reads.inc({ result });
  }

  dependency(name: Dependency, error?: unknown): void {
    const works = error === undefined;
    this.up.set({ dependency: name }, works ? 1 : 0);
    if (this.state.get(name) === works) return;
    const first = !this.state.has(name);
    this.state.set(name, works);
    if (!works) this.log.warn({ dependency: name, reason: reasonOf(error) }, CONSEQUENCE[name]);
    else if (!first) this.log.info({ dependency: name }, `${name} works again`);
  }
}

const CONSEQUENCE: Record<Dependency, string> = {
  strapi: 'strapi fails: the answers come from the last copy, which may be old',
  redis: 'redis fails: the answers come from strapi, without a cache',
};

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message;
}
