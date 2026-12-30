/**
 * How a read was answered: from the current copy, after reading the source, from the source without a cache, from
 * a copy that may be old because the source fails, or not at all.
 */
export type ReadResult = 'hit' | 'miss' | 'direct' | 'stale' | 'unavailable';
export type Dependency = 'strapi' | 'redis';

export interface CatalogMonitor {
  read(result: ReadResult): void;
  /** Called after every use. error is only there when it failed. */
  dependency(name: Dependency, error?: unknown): void;
}
